-- For a disposable local test cluster only.
do $safety$ begin
  if current_database()<>'guards_fixture' or current_user<>'guards_synthetic' or inet_server_addr() is distinct from '127.0.0.1'::inet
  then raise exception 'Only use the isolated synthetic guard fixture'; end if;
end $safety$;
do $test$
declare actor uuid:=gen_random_uuid(); gid uuid:=gen_random_uuid(); oldrev timestamptz:=now(); dep uuid:=gen_random_uuid();
 site uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); day date:=(now() at time zone 'Asia/Karachi')::date-1;
begin
 insert into profiles values(actor,'admin',true,'akss');
 perform set_config('test.actor',actor::text,true);
 insert into guards(id,k_no) values(gid,1001);
 begin perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1001','mistaken test entry');raise exception 'admin deletion';exception when insufficient_privilege then null;end;
 update profiles set role='super_admin',company_id='other';
 begin perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1001','mistaken test entry');raise exception 'cross-tenant deletion';exception when insufficient_privilege then null;end;
 update profiles set company_id='akss';
 begin update guards set k_no=1002;raise exception 'renumbered';exception when insufficient_privilege then null;end;
 begin delete from guards;raise exception 'raw deletion';exception when insufficient_privilege then null;end;
 begin perform delete_unlinked_guard_mistake(gid,oldrev-interval '1 day','DELETE K-1001','mistaken test entry');raise exception 'stale deletion';exception when invalid_parameter_value then null;end;
 begin perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1002','mistaken test entry');raise exception 'bad confirmation';exception when invalid_parameter_value then null;end;
 insert into documents values(gid,null);
 begin perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1001','mistaken test entry');raise exception 'document deletion';exception when foreign_key_violation then null;end;
 delete from documents;
 insert into payroll_records values(gid,15000);
 begin perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1001','mistaken test entry');raise exception 'cascade deletion';exception when foreign_key_violation then null;end;
 if (select count(*) from payroll_records)<>1 then raise exception 'deleted pay';end if;
 delete from payroll_records;
 perform delete_unlinked_guard_mistake(gid,oldrev,'DELETE K-1001','mistaken test entry');
 if exists(select from guards) or (select count(*) from audit_logs where actor_id=actor and entity_id=gid)<>1 then raise exception 'deletion audit';end if;
 insert into guards(id,k_no,status,enrollment_review_status) values(gid,1001,'active','approved');
 insert into payroll_records values(gid,15000);
 insert into sites values(site,gen_random_uuid(),true,'akss');
 insert into site_service_assignments values(sa,site,day-8,null,false,'active','approved');
 insert into deployments values(dep,gid,'active','standard',day-8,null,sa,null,null);
 insert into attendance_records(guard_id,deployment_id,site_id,date,status,result_origin,is_provisional,human_review_required,created_by)
 select gid,dep,site,day-n,'absent','manual',false,false,actor from generate_series(0,4)n;
 if (select count(*) from private.confirmed_roster_absences(day))<>1 then raise exception 'missing eligible'; end if;
 update attendance_records set result_origin='system',is_provisional=true where date=day;
 if exists(select from private.confirmed_roster_absences(day)) then raise exception 'system absence';end if;
 update attendance_records set result_origin='manual',is_provisional=false;
 insert into leave_requests values(gid,'approved',day-2,day-2);
 if exists(select from private.confirmed_roster_absences(day)) then raise exception 'leave';end if;
 delete from leave_requests;
 update attendance_records set status='present' where date=day-2;
 if exists(select from private.confirmed_roster_absences(day)) then raise exception 'presence';end if;
 update attendance_records set status='absent';
 insert into attendance_review_items values(gid,'akss',site,day,null);
 if exists(select from private.confirmed_roster_absences(day)) then raise exception 'unresolved';end if;
 delete from attendance_review_items;
 update attendance_records set superseded_at=now() where date=day;
 if exists(select from private.confirmed_roster_absences(day)) then raise exception 'missing';end if;
 update attendance_records set superseded_at=null;
 if (now() at time zone 'Asia/Karachi')::time>=time '08:30' then
   if public.process_guard_five_day_absence_rule(day)<>1 then raise exception 'expected one';end if;
   if public.process_guard_five_day_absence_rule(day)<>0 then raise exception 'repeat';end if;
   if not exists(select from guards where status='inactive') or not exists(select from deployments where status='ended') or not exists(select from guard_absence_alerts where jsonb_array_length(details->'attendance_ids')=5) or (select amount from payroll_records)<>15000 then raise exception 'inactivation results';end if;
 else
   begin perform public.process_guard_five_day_absence_rule(day);raise exception 'unexpected early execution' using errcode='22023';exception when raise_exception then null;end;
 end if;
end $test$;
