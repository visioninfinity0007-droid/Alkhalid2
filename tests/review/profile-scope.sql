-- Isolated PostgreSQL fixture only. Run with psql -X -v ON_ERROR_STOP=1.
begin;
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns integer language sql as 'select 1';
create table profiles(id int,role text,company_id text,is_active boolean);
create table supervisor_site_assignments(supervisor_id int,site_id int,company_id text,shift_type text,status text,effective_from date,effective_to date);
create table sites(id int,company_id text,historical_only boolean,latitude numeric,longitude numeric,coordinate_status text,coordinate_review_required boolean);
create table deployments(guard_id int,site_service_assignment_id int,contract_service_id int,shift_type text,status text,start_date date,end_date date);
create table site_service_assignments(id int,site_id int,company_id text);
create table contract_services(id int,site_id int);
create table guards(id int,k_no int,name text,company_id text,cell_number text,date_of_birth date,status text,merged_into_guard_id int,master_guard_id int,historical_only boolean,duplicate_status text);
create table documents(company_id text,document_type_key text,status text,deleted_at date,linked_record_type text,linked_record_id int,entity_type text,entity_id int);
insert into profiles values(1,'supervisor','akss',true);
insert into supervisor_site_assignments values(1,10,'akss','day','active',current_date-2,null),(2,20,'akss','both','active',current_date-2,null);
insert into sites values(10,'akss',false,25,65,'legacy',false),(20,'akss',false,25,65,'verified',false);
insert into deployments values(1,1,null,'day','active',current_date-2,null),(2,2,null,'day','active',current_date-2,null),(3,1,null,'night','active',current_date-2,null);
insert into site_service_assignments values(1,10,'akss'),(2,20,'akss');
insert into guards select i,i,'Sample','akss','',null,'active',null,null,false,null from generate_series(1,3) i;
insert into documents values('akss','guard_cnic_front','active',null,'guard',1,null,null),('akss','guard_cnic_back','archived',null,'guard',1,null,null);
\i supabase/migrations/20261216010000_assigned_guard_profile_gaps.sql
set local role authenticated;
do $$ begin
 assert (select count(*)=1 and bool_and(register_no='1' and mobile and dob and not front and back) from assigned_guard_profile_gaps());
end $$;
reset role;
update profiles set role='enroller';
do $$ begin assert not exists(select from assigned_guard_profile_gaps()); end $$;
update profiles set role='supervisor';
update supervisor_site_assignments set effective_to=current_date-2;
do $$ begin
 assert not exists(select from assigned_guard_profile_gaps());
 assert not has_function_privilege('anon','assigned_guard_profile_gaps()','execute');
end $$;
drop function assigned_guard_profile_gaps();
rollback;
