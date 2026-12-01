-- Synthetic disposable DB only: one-statement snapshot, not an operating RPC.
do $$begin if current_setting('kits.autobid_isolated_fixture',true) is distinct from 'yes' then raise exception 'isolated_test_only'; end if; end$$;
create schema hourly_fixture;
create table hourly_fixture.admin(id uuid primary key,active boolean not null);
create table hourly_fixture.session(id uuid primary key,admin_id uuid not null references hourly_fixture.admin,active boolean not null,expires_at timestamptz not null);
create table hourly_fixture.target(id uuid primary key,kind text not null,provider_id text not null,account_id text not null,connection_id uuid not null,connection_generation uuid not null,grant_generation uuid not null,connection_active boolean not null,grant_active boolean not null);
-- A single SQL statement observes one PostgreSQL statement snapshot for all
-- authority rows. The session identity is provided by a trusted server only.
create function hourly_fixture.authorize(p_admin uuid,p_session uuid,p_target uuid) returns jsonb language sql as $$
 select jsonb_build_object('actor',jsonb_build_object('adminId',a.id,'sessionId',s.id),'binding',jsonb_build_object('targetKey',t.id,'kind',t.kind,'targetId',t.provider_id,'accountId',t.account_id,'connectionId',t.connection_id,'connectionGeneration',t.connection_generation,'grantGeneration',t.grant_generation))
 from hourly_fixture.admin a join hourly_fixture.session s on s.admin_id=a.id cross join hourly_fixture.target t
 where a.id=p_admin and s.id=p_session and t.id=p_target and a.active and s.active and s.expires_at>clock_timestamp() and t.connection_active and t.grant_active;
$$;
revoke all on all tables in schema hourly_fixture from public;
revoke all on all functions in schema hourly_fixture from public;
