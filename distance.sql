begin;
create table sites(id int, latitude numeric, longitude numeric, coordinate_status text, coordinate_review_required boolean);
insert into sites values(10,25,65,'legacy',false),(20,25,65,'verified',false),(30,25,65,'verified',true),(40,null,null,'legacy',true);
create function public.akss_whatsapp_attendance_capture(jsonb,text,text,text,bigint) returns bigint language sql as $$ select count(*) from public.sites
    where id = $5
      and latitude is not null
      and longitude is not null;$$;
-- Restrict the existing distance lookup only. Fail on function drift.
do $patch$
declare
  fn regprocedure := 'public.akss_whatsapp_attendance_capture(jsonb,text,text,text,bigint)'::regprocedure;
  needle text := $src$and latitude is not null
      and longitude is not null;$src$;
  replacement text := $src$and coordinate_status = 'verified'
      and coordinate_review_required is false
      and latitude between 23 and 38
      and longitude between 60 and 78;$src$;
  body text := pg_get_functiondef(fn);
begin
  if array_length(string_to_array(body,needle),1) is distinct from 2
    or (select md5(prosrc) from pg_proc where oid=fn) <> 'd41d8cd98f00b204e9800998ecf8427e'
  then raise exception 'Unexpected capture definition. Review before applying.'; end if;
  execute replace(body,needle,replacement);
end $patch$;

do $$ begin
 assert akss_whatsapp_attendance_capture(null,null,null,null,10)=0;
 assert akss_whatsapp_attendance_capture(null,null,null,null,20)=1;
 assert akss_whatsapp_attendance_capture(null,null,null,null,30)=0;
 assert akss_whatsapp_attendance_capture(null,null,null,null,40)=0;
end $$;
-- Restrict the existing distance lookup only. Fail on function drift.
do $patch$
declare
  fn regprocedure := 'public.akss_whatsapp_attendance_capture(jsonb,text,text,text,bigint)'::regprocedure;
  needle text := $src$and coordinate_status = 'verified'
      and coordinate_review_required is false
      and latitude between 23 and 38
      and longitude between 60 and 78;$src$;
  replacement text := $src$and latitude is not null
      and longitude is not null;$src$;
  body text := pg_get_functiondef(fn);
begin
  if array_length(string_to_array(body,needle),1) is distinct from 2
    or (select md5(replace(prosrc,needle,replacement)) from pg_proc where oid=fn) <> 'd41d8cd98f00b204e9800998ecf8427e'
  then raise exception 'Unexpected capture definition. Review before applying.'; end if;
  execute replace(body,needle,replacement);
end $patch$;

do $$ begin
 assert akss_whatsapp_attendance_capture(null,null,null,null,10)=1;
 assert (select prosrc=$src$ select count(*) from public.sites
    where id = $5
      and latitude is not null
      and longitude is not null;$src$ from pg_proc where proname='akss_whatsapp_attendance_capture');
end $$;
rollback;
