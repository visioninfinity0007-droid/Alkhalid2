-- Retire both ways of changing an existing register number.
begin;
drop function if exists public.correct_guard_register_number(uuid,integer,integer,text,uuid);
drop function if exists public.swap_guard_k_no(uuid,uuid,uuid,text);
revoke delete on public.guards from public, anon, authenticated, service_role;

create function private.protect_guard_register() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='DELETE' then
    if current_user<>pg_get_userbyid((select proowner from pg_proc where oid='public.delete_unlinked_guard_mistake(uuid,timestamptz,text,text)'::regprocedure))
       or current_setting('akss.delete_guard_mistake',true) is distinct from old.id::text then
      raise exception 'Use the audited mistaken profile action' using errcode='42501';
    end if;
    return old;
  end if;
  if new.k_no is distinct from old.k_no then
    raise exception 'Existing register numbers cannot be changed' using errcode='42501';
  end if;
  return new;
end $$;

create function public.delete_unlinked_guard_mistake(
  p_guard uuid,p_revision timestamptz,p_confirmation text,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid:=auth.uid();
  g public.guards%rowtype;
  ref record;
  linked boolean;
begin
  perform 1 from public.profiles where id=actor and is_active and company_id='akss' and role::text='super_admin' for share;
  if not found then raise exception 'Super Admin required' using errcode='42501'; end if;
  select * into g from public.guards where id=p_guard and company_id='akss' for update;
  if not found or p_revision is null or g.updated_at is distinct from p_revision
    or p_confirmation is distinct from ('DELETE K-'||coalesce(g.k_no::text,'UNASSIGNED'))
    or coalesce(length(btrim(p_reason)),0) not between 10 and 300 then
    raise exception 'Check the confirmation and reload this profile' using errcode='22023';
  end if;
  -- Never convert a termination or imported record into a deletion.
  if g.master_guard_id is not null or g.merged_into_guard_id is not null or g.duplicate_group_id is not null
    or g.migration_batch_id is not null or g.source_file is not null or g.source_document_id is not null
    or g.historical_source_document_id is not null or g.enrollment_candidate_id is not null
    or g.current_site_id is not null or g.supervisor_id is not null or g.supervisor_guard_id is not null
    or nullif(g.photo_url,'') is not null or nullif(g.photograph_url,'') is not null
    or g.date_of_discharge is not null or g.termination_date is not null or g.resignation_date is not null
    or g.status in ('discharged','on_leave','suspended','terminated')
    or (g.status in ('active','available') and coalesce(g.enrollment_review_status,'approved')='approved')
    or exists(select from public.documents where entity_id=g.id or linked_record_id=g.id)
    or exists(select from public.document_links where linked_record_id=g.id)
    or exists(select from public.guard_status_history where guard_id=g.id)
    or exists(select from public.guard_kno_history where source_guard_id=g.id or (company_id='akss' and kno::text=g.k_no::text))
    or exists(select from public.guards where master_guard_id=g.id or merged_into_guard_id=g.id)
    or exists(select from public.enrollment_candidates where matched_guard_id=g.id)
    or exists(select from public.attendance_monthly_guard_matrix where guard_id=g.id)
    or exists(select from public.attendance_monthly_movement_summary where guard_id=g.id)
    or exists(select from public.attendance_source_import_actions where guard_id=g.id)
    or exists(select from public.guard_cnic_merge_field_fills where source_guard_id=g.id or master_guard_id=g.id)
  then raise exception 'Protected profile' using errcode='23503'; end if;

  -- Reject even CASCADE and SET NULL links. No record in a child table is edited.
  for ref in
    select k.conrelid::regclass as rel,a.attname as col,k.convalidated,cardinality(k.conkey) as keys
    from pg_constraint k join pg_attribute a on a.attrelid=k.conrelid and a.attnum=any(k.conkey)
    where k.contype='f' and k.confrelid='public.guards'::regclass
  loop
    if ref.keys<>1 then raise exception 'Unrecognized reference' using errcode='23503'; end if;
    execute format('select exists(select from %s where %I=$1)',ref.rel,ref.col) into linked using g.id;
    if linked then raise exception 'Linked profile' using errcode='23503'; end if;
  end loop;
  insert into public.audit_logs(company_id,actor_id,action,entity_type,entity_id,details)
  values ('akss',actor,'guard_mistake_deleted','guard',g.id,
    jsonb_build_object('k_no',g.k_no,'reason',btrim(p_reason),'revision',g.updated_at));
  perform set_config('akss.delete_guard_mistake',g.id::text,true);
  delete from public.guards where id=g.id and company_id='akss' and updated_at=p_revision;
  if not found then raise exception 'Profile changed'; end if;
  perform set_config('akss.delete_guard_mistake','',true);
  return g.id;
end $$;
revoke all on function public.delete_unlinked_guard_mistake(uuid,timestamptz,text,text) from public,anon,service_role;
grant execute on function public.delete_unlinked_guard_mistake(uuid,timestamptz,text,text) to authenticated;
create trigger protect_guard_register before update or delete on public.guards
  for each row execute function private.protect_guard_register();
commit;
