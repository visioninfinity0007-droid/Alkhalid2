-- A missing day, an unverified absence or a conflicting record never counts.
begin;
do $check$
begin
  if (select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex')
      from pg_proc where oid='public.process_guard_five_day_absence_rule(date)'::regprocedure)
     is distinct from 'b9090e5e5654d68d7974d4ad161dcf30cd0db264fa9e41cd97b6b869d5c367f0' then
    raise exception 'Review installed five-day function before replacing it';
  end if;
end $check$;

create function private.confirmed_roster_absences(p_day date)
returns table(guard_id uuid,deployment_id uuid,site_id uuid,client_id uuid,evidence uuid[])
language sql stable security invoker set search_path=pg_catalog as $$
  select g.id,d.id,s.id,s.client_id,array_agg(a.id order by a.date)
  from public.guards g
  join public.deployments d on d.guard_id=g.id and d.status='active' and d.assignment_type='standard'
    and d.start_date<=p_day-4 and (d.end_date is null or d.end_date>=p_day)
  join public.site_service_assignments sa on sa.id=d.site_service_assignment_id
    and sa.start_date<=p_day-4 and (sa.end_date is null or sa.end_date>=p_day)
    and sa.status='active' and sa.approval_status='approved' and sa.human_review_required is false
  join public.sites s on s.id=sa.site_id and s.company_id='akss' and s.is_operational_active
  join public.attendance_records a on a.guard_id=g.id and a.superseded_at is null
    and a.date between p_day-4 and p_day+1
  where g.company_id='akss' and g.status in ('active','available')
    and g.enrollment_review_status='approved' and g.merged_into_guard_id is null and g.master_guard_id is null
    and (g.status_updated_at is null or (g.status_updated_at at time zone 'Asia/Karachi')::date<=p_day-4)
    and not exists (select from public.deployments x where x.guard_id=g.id and x.id<>d.id
      and (x.status in ('active','scheduled') or (x.start_date<=p_day+1 and coalesce(x.end_date,'infinity')>=p_day-4 and x.status='ended')))
    and not exists (select from public.leave_requests l where l.guard_id=g.id
      and lower(coalesce(l.status,'')) not in ('rejected','cancelled','canceled')
      and coalesce(l.start_date,'-infinity')<=p_day+1 and coalesce(l.end_date,'infinity')>=p_day-4)
    and not exists (select from public.attendance_review_items i where i.company_id='akss'
      and (i.guard_id=g.id or (i.guard_id is null and i.site_id=s.id))
      and (i.attendance_date is null or i.attendance_date between p_day-4 and p_day+1) and i.resolved_at is null)
    and not exists (select from public.attendance_capture_events e where (e.guard_id=g.id or
        (e.guard_id is null and e.k_no::text=g.k_no::text))
      and (e.attendance_date is null or e.attendance_date between p_day-4 and p_day+1)
      and coalesce(e.validation_status,'') not in ('rejected','archived')
      and (e.converted_attendance_id is null or coalesce(e.validation_status,'') not in ('approved','resolved','converted')))
    and not exists (select from public.guard_absence_alerts h where h.guard_id=g.id and h.streak_end_date>=p_day-4)
  group by g.id,d.id,s.id,s.client_id
  having count(*)=5 and count(distinct a.date)=5
    and count(*) filter(where a.date<=p_day and a.status::text='absent' and a.result_origin='manual'
      and a.is_provisional is false and a.human_review_required is false
      and coalesce(a.updated_by,a.created_by) is not null and a.deployment_id=d.id and a.site_id=s.id)=5
$$;
revoke all on function private.confirmed_roster_absences(date) from public,anon,authenticated,service_role;

create or replace function public.process_guard_five_day_absence_rule(
 p_as_of_date date default (((now() at time zone 'Asia/Karachi')::date - 1))
) returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare r record; processed integer:=0; local_now timestamp:=now() at time zone 'Asia/Karachi';
begin
  if p_as_of_date is distinct from local_now::date-1 or local_now::time<time '08:30' then
    raise exception 'Only the last closed roster window can run';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('akss.confirmed_absence',0)) then return 0; end if;
  if not exists(select from private.confirmed_roster_absences(p_as_of_date)) then return 0; end if;
  -- Fail closed on concurrent writes. Re-read all evidence after taking locks.
  lock table public.attendance_records,public.attendance_review_items,public.attendance_capture_events,
    public.leave_requests,public.deployments,public.guard_absence_alerts,public.site_service_assignments,
    public.sites,public.guards in share row exclusive mode nowait;
  for r in select * from private.confirmed_roster_absences(p_as_of_date) loop
    update public.deployments set status='ended',end_date=p_as_of_date,updated_at=now(),
      reason=concat_ws(' | ',nullif(reason,''),'Five confirmed roster absences')
    where id=r.deployment_id and guard_id=r.guard_id and status='active';
    if not found then raise exception 'Deployment changed'; end if;
    update public.guards set status='inactive',current_site_id=null,
      status_reason=format('Five confirmed roster absences from %s to %s',p_as_of_date-4,p_as_of_date),
      status_source='five_day_absence_rule',status_updated_at=now(),status_updated_by=null,updated_at=now(),updated_by=null
    where id=r.guard_id and company_id='akss' and status in ('active','available');
    if not found then raise exception 'Guard changed'; end if;
    insert into public.guard_absence_alerts(company_id,guard_id,deployment_id,client_id,site_id,
       streak_start_date,streak_end_date,consecutive_days,status,detected_at,inactivated_at,details)
    values ('akss',r.guard_id,r.deployment_id,r.client_id,r.site_id,p_as_of_date-4,p_as_of_date,5,'open',now(),now(),
       jsonb_build_object('rule','five_consecutive_absences','attendance_ids',r.evidence,'automatic_action','guard_inactivated_and_active_deployments_ended'));
    processed:=processed+1;
  end loop;
  return processed;
end $$;
revoke all on function public.process_guard_five_day_absence_rule(date) from public,anon,authenticated,service_role;
commit;
