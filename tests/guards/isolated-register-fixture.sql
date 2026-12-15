-- For a disposable local test cluster only.
do $safety$ begin
  if current_database()<>'guards_fixture' or current_user<>'guards_synthetic' or inet_server_addr() is distinct from '127.0.0.1'::inet
  then raise exception 'Only use the isolated synthetic guard fixture'; end if;
end $safety$;
-- Run on an empty disposable PostgreSQL 17 database only.
create role authenticated;
create role anon;
create role service_role;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
create table public.profiles(id uuid primary key,role text,is_active boolean,company_id text);
create table public.guards(id uuid primary key,company_id text default 'akss',status text default 'pending_enrollment',
 enrollment_review_status text default 'pending_review',k_no int,updated_at timestamptz default now(),
 master_guard_id uuid,merged_into_guard_id uuid,duplicate_group_id uuid,migration_batch_id uuid,source_file text,
 source_document_id uuid,historical_source_document_id uuid,enrollment_candidate_id uuid,current_site_id uuid,supervisor_id uuid,supervisor_guard_id uuid,
 photo_url text,photograph_url text,date_of_discharge date,termination_date date,resignation_date date,status_source text,status_updated_at timestamptz,
 status_reason text,status_updated_by uuid,updated_by uuid);
create table public.documents(entity_id uuid,linked_record_id uuid);
create table public.document_links(linked_record_id uuid);
create table public.guard_status_history(guard_id uuid);
create table public.guard_kno_history(source_guard_id uuid,kno integer,company_id text);
create table public.enrollment_candidates(matched_guard_id uuid);
create table public.attendance_monthly_guard_matrix(guard_id uuid);
create table public.attendance_monthly_movement_summary(guard_id uuid);
create table public.attendance_source_import_actions(guard_id uuid);
create table public.guard_cnic_merge_field_fills(source_guard_id uuid,master_guard_id uuid);
create table public.audit_logs(company_id text,actor_id uuid,action text,entity_type text,entity_id uuid,details jsonb);
create table public.deployments(id uuid primary key,guard_id uuid references guards on delete cascade,status text,assignment_type text,
 start_date date,end_date date,site_service_assignment_id uuid,updated_at timestamptz,reason text);
create table public.site_service_assignments(id uuid primary key,site_id uuid,start_date date,end_date date,human_review_required boolean,status text,approval_status text);
create table public.sites(id uuid primary key,client_id uuid,is_operational_active boolean,company_id text);
create table public.attendance_records(id uuid default gen_random_uuid(),guard_id uuid,deployment_id uuid,site_id uuid,date date,
 status text,result_origin text,is_provisional boolean,human_review_required boolean,updated_by uuid,created_by uuid,superseded_at timestamptz);
create table public.leave_requests(guard_id uuid,status text,start_date date,end_date date);
create table public.attendance_review_items(guard_id uuid,company_id text,site_id uuid,attendance_date date,resolved_at timestamptz);
create table public.attendance_capture_events(guard_id uuid,k_no int,attendance_date date,validation_status text,converted_attendance_id uuid);
create table public.guard_absence_alerts(company_id text,guard_id uuid,deployment_id uuid,client_id uuid,site_id uuid,
 streak_start_date date,streak_end_date date,consecutive_days int,status text,detected_at timestamptz,inactivated_at timestamptz,details jsonb);
create table public.payroll_records(guard_id uuid references guards on delete cascade,amount numeric);
