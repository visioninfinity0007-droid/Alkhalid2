create index if not exists idx_attendance_records_guard_date_current
  on public.attendance_records(guard_id, date)
  where superseded_at is null;

create or replace function public.process_guard_five_day_absence_rule(
  p_as_of_date date default (((now() at time zone 'Asia/Karachi')::date - 1))
)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog','public'
as $function$
declare
  r record;
  v_processed integer := 0;
  v_guard_status text;
  v_reason text;
begin
  for r in
    with candidate as (
      select distinct on (d.guard_id)
        d.guard_id,
        d.id as deployment_id,
        coalesce(ssa.site_id, cs.site_id) as site_id,
        s.client_id,
        g.company_id
      from public.deployments d
      join public.guards g on g.id=d.guard_id
      left join public.site_service_assignments ssa on ssa.id=d.site_service_assignment_id
      left join public.contract_services cs on cs.id=d.contract_service_id
      left join public.sites s on s.id=coalesce(ssa.site_id,cs.site_id)
      where d.status='active'
        and coalesce(d.assignment_type,'standard')='standard'
        and d.start_date<=p_as_of_date
        and (d.end_date is null or d.end_date>=p_as_of_date)
        and lower(coalesce(g.status,'')) in ('active','available')
      order by d.guard_id,d.start_date desc,d.created_at desc
    ),
    target as (
      select c.*, gs::date as attendance_date
      from candidate c
      cross join generate_series(p_as_of_date-4,p_as_of_date,interval '1 day') gs
    ),
    historical as (
      select
        v.guard_id,
        (j.day_value->>'date')::date as attendance_date,
        bool_or(lower(coalesce(j.day_value->>'status','')) in ('absent','not_present')) as absent_evidence,
        bool_or(lower(coalesce(j.day_value->>'status','')) in ('present','approved','late','duty_elsewhere')) as worked_evidence
      from public.v_attendance_register_monthly v
      cross join lateral jsonb_each(v.days) as j(day_key,day_value)
      where v.guard_id is not null
        and v.historical_source=true
        and coalesce(v.assignment_type,'standard')='standard'
        and (j.day_value->>'date')::date between p_as_of_date-4 and p_as_of_date
      group by v.guard_id,(j.day_value->>'date')::date
    ),
    canonical as (
      select
        ar.guard_id,
        ar.date as attendance_date,
        bool_or(ar.status in ('absent'::public.attendance_status,'not_present'::public.attendance_status)
          and coalesce(ar.is_provisional,false)=false
          and coalesce(d.assignment_type,'standard')='standard') as absent_evidence,
        bool_or(ar.status in ('present'::public.attendance_status,'approved'::public.attendance_status,'late'::public.attendance_status,'duty_elsewhere'::public.attendance_status)) as worked_evidence
      from public.attendance_records ar
      left join public.deployments d on d.id=ar.deployment_id
      where ar.superseded_at is null
        and ar.date between p_as_of_date-4 and p_as_of_date
      group by ar.guard_id,ar.date
    ),
    daily as (
      select t.*,
        coalesce(h.absent_evidence,false) or coalesce(ca.absent_evidence,false) as absent_evidence,
        coalesce(h.worked_evidence,false) or coalesce(ca.worked_evidence,false) as worked_evidence
      from target t
      left join historical h on h.guard_id=t.guard_id and h.attendance_date=t.attendance_date
      left join canonical ca on ca.guard_id=t.guard_id and ca.attendance_date=t.attendance_date
    ),
    qualified as (
      select guard_id
      from daily
      group by guard_id
      having count(*) filter(where absent_evidence and not worked_evidence)=5
    )
    select c.*
    from candidate c
    join qualified q using(guard_id)
  loop
    select lower(coalesce(status,'')) into v_guard_status
    from public.guards where id=r.guard_id for update;
    if v_guard_status not in ('active','available') then continue; end if;

    if not exists(
      select 1 from public.deployments d
      where d.guard_id=r.guard_id and d.status='active'
        and coalesce(d.assignment_type,'standard')='standard'
        and d.start_date<=p_as_of_date and (d.end_date is null or d.end_date>=p_as_of_date)
    ) then continue; end if;

    v_reason:=format(
      'Automatically inactivated after 5 consecutive roster absences (%s to %s) with no Present, Late, or Duty Elsewhere attendance anywhere.',
      (p_as_of_date-4)::text,p_as_of_date::text
    );

    update public.deployments
    set status='ended',
        end_date=case when end_date is null or end_date>p_as_of_date then p_as_of_date else end_date end,
        reason=concat_ws(' | ',nullif(reason,''),'Auto-ended by 5-day consecutive absence rule.'),
        updated_at=now()
    where guard_id=r.guard_id and status='active';

    update public.guards
    set status='inactive',current_site_id=null,status_reason=v_reason,status_source='five_day_absence_rule',
        status_updated_at=now(),status_updated_by=null,updated_by=null,updated_at=now()
    where id=r.guard_id;

    insert into public.guard_absence_alerts(
      company_id,guard_id,deployment_id,client_id,site_id,streak_start_date,streak_end_date,
      consecutive_days,status,detected_at,inactivated_at,details
    ) values(
      coalesce(r.company_id,'akss'),r.guard_id,r.deployment_id,r.client_id,r.site_id,p_as_of_date-4,p_as_of_date,
      5,'open',now(),now(),jsonb_build_object(
        'rule','five_consecutive_absences','required_status','absent',
        'worked_anywhere_breaks_streak',jsonb_build_array('present','late','duty_elsewhere'),
        'automatic_action','guard_inactivated_and_active_deployments_ended'
      )
    ) on conflict(guard_id,streak_end_date) do nothing;

    v_processed:=v_processed+1;
  end loop;
  return v_processed;
end
$function$;

revoke all on function public.process_guard_five_day_absence_rule(date) from public,anon,authenticated;
grant execute on function public.process_guard_five_day_absence_rule(date) to service_role;
