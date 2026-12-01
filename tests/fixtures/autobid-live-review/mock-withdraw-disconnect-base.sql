-- Disposable, synthetic schemas for testing the existing withdrawal and
-- disconnect function bodies. No hosted database or real users are used.
create schema auth;create schema kitsnode_ads_private;create schema kitsnode_member_private;create schema candidate_mock;
create table auth.users(id uuid primary key,raw_app_meta_data jsonb);
create table kitsnode_member_private.deletion_access_blocks(subject_id uuid,request_id uuid);
create function public.kits_member_deletion_step(p_step text,p_subject uuid,p_request uuid) returns text language plpgsql as $$
begin if p_step<>'reserve' then return 'invalid';end if;insert into kitsnode_member_private.deletion_access_blocks values(p_subject,p_request);return 'reserved';end $$;
create table kitsnode_ads_private.connections(id uuid primary key,user_id uuid not null,approved_by uuid,status text not null,write_verified boolean not null default false,revision bigint not null default 0,updated_at timestamptz default now());
create table kitsnode_ads_private.rules(id uuid primary key,connection_id uuid,enabled boolean,version bigint);
create table kitsnode_ads_private.attempts(id uuid primary key,rule_id uuid,owner_id uuid);
create table kitsnode_ads_private.attempt_events(attempt_id uuid);
create table kitsnode_ads_private.ownership_evidence(connection_id uuid,user_id uuid,recorded_by uuid,revoked_by uuid);
create table kitsnode_ads_private.shopping_shadow_rules(id uuid primary key,connection_id uuid);
create table kitsnode_ads_private.shopping_shadow_history(id uuid primary key,rule_id uuid);
create table kitsnode_ads_private.shadow_schedule_claims(connection_id uuid,rule_id uuid,entry_id uuid);
create table kitsnode_ads_private.master_report_cooldowns(connection_id uuid);
create table kitsnode_ads_private.request_limits(user_id uuid);
-- A distinct, intentionally non-FK test candidate illustrates the privacy and
-- disconnect risk if new functionality duplicates rather than binds authority.
create table candidate_mock.mirror(connection_id uuid primary key,owner_id uuid not null,connected boolean not null,running boolean not null);
create table candidate_mock.history(connection_id uuid,owner_id uuid,kind text);
create function candidate_mock.unsafe_can_simulate(p_conn uuid) returns boolean language sql as $$select coalesce((select connected and running from candidate_mock.mirror where connection_id=p_conn),false)$$;
-- Candidate only: shared auth user -> connection -> mirror lock order with
-- withdrawal. A real implementation must integrate all actual stop paths.
create function candidate_mock.guard_and_append(p_owner uuid,p_conn uuid) returns boolean language plpgsql as $$
declare v kitsnode_ads_private.connections%rowtype;m candidate_mock.mirror%rowtype;
begin
 perform 1 from auth.users where id=p_owner for update;if not found then return false;end if;
 select * into v from kitsnode_ads_private.connections where id=p_conn and user_id=p_owner for update;
 if not found or v.status<>'read_connected' then return false;end if;
 select * into m from candidate_mock.mirror where connection_id=p_conn and owner_id=p_owner for update;
 if not found or not(m.running and m.connected) then return false;end if;
 insert into candidate_mock.history values(p_conn,p_owner,'mock_only');return true;
end $$;
