-- Rollback after reverting UI: drop function public.assigned_guard_profile_gaps();
create function public.assigned_guard_profile_gaps()
returns table(register_no text, guard_label text, mobile boolean, dob boolean, front boolean, back boolean)
language sql stable security definer set search_path = pg_catalog
as $$
  with today as (select timezone('Asia/Karachi',now())::date as day),
  assigned as (
    select distinct d.guard_id, x.company_id
    from public.profiles p
    join public.supervisor_site_assignments x on x.supervisor_id=p.id and x.company_id=p.company_id
    join public.sites s on s.id=x.site_id and s.company_id=x.company_id and s.historical_only is not true
    cross join today t
    join public.deployments d on d.status='active' and d.start_date<=t.day and (d.end_date is null or d.end_date>=t.day)
    left join public.site_service_assignments a on a.id=d.site_service_assignment_id and a.company_id=x.company_id
    left join public.contract_services c on c.id=d.contract_service_id and d.site_service_assignment_id is null
    where p.id=auth.uid() and p.is_active and p.role='supervisor' and p.company_id='akss'
      and x.status='active' and x.effective_from<=t.day and (x.effective_to is null or x.effective_to>=t.day)
      and coalesce(a.site_id,c.site_id)=s.id and (x.shift_type='both' or lower(x.shift_type::text)=lower(d.shift_type::text))
  ), gaps as (
    select g.k_no::text, g.name::text, nullif(btrim(g.cell_number),'') is null as mobile,
      g.date_of_birth is null as dob, not scans.has_front as front, not scans.has_back as back
    from assigned a join public.guards g on g.id=a.guard_id and g.company_id=a.company_id
    cross join lateral (
      select count(*) filter(where doc.document_type_key='guard_cnic_front')>0 as has_front,
        count(*) filter(where doc.document_type_key='guard_cnic_back')>0 as has_back
      from public.documents doc where doc.company_id=g.company_id and doc.deleted_at is null
        and doc.status::text is distinct from 'archived'
        and coalesce(doc.linked_record_type,'guard')='guard' and coalesce(doc.entity_type,'guard')='guard'
        and coalesce(doc.linked_record_id::text,doc.entity_id::text)=g.id::text
        and (doc.entity_id is null or doc.entity_id::text=g.id::text)
    ) scans
    where g.status in ('active','available') and g.merged_into_guard_id is null and g.master_guard_id is null
      and g.historical_only is not true and g.duplicate_status is distinct from 'duplicate_linked'
  ) select * from gaps where gaps.mobile or gaps.dob or gaps.front or gaps.back;
$$;
revoke all on function public.assigned_guard_profile_gaps() from public, anon;
grant execute on function public.assigned_guard_profile_gaps() to authenticated;
