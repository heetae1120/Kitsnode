-- Disposable synthetic fixture only; not an operational migration.
do $$begin if current_setting('kits.autobid_isolated_fixture',true) is distinct from 'yes' then raise exception 'isolated_test_only'; end if; end$$;
create schema budget_fixture;
create role budget_fixture_importer nologin noinherit;
grant usage on schema budget_fixture to budget_fixture_importer;
create table budget_fixture.target(id uuid primary key, kind text not null check(kind in ('product','keyword')), provider_id text not null, connection_id uuid not null, account_id text not null, budget bigint check(budget between 0 and 1000000000), running boolean not null default true, version bigint not null default 0, stop_day date, stop_reason text);
create table budget_fixture.delegation(connection_id uuid primary key, account_id text not null, generation uuid not null, grant_generation uuid not null, active boolean not null);
create table budget_fixture.target_generation(target uuid primary key references budget_fixture.target, generation uuid not null, grant_generation uuid not null);
create table budget_fixture.evidence(target uuid primary key references budget_fixture.target, kind text not null, provider_id text not null, connection_id uuid not null, account_id text not null, connection_generation uuid not null, grant_generation uuid not null, day_kst date not null, spend bigint not null check(spend>=0), observed_at timestamptz not null, as_of timestamptz not null, complete boolean not null, currency text not null);
create table budget_fixture.config(singleton boolean primary key default true check(singleton), enabled boolean not null default false, max_observed_age interval, max_data_age interval);
insert into budget_fixture.config(singleton) values(true);
create table budget_fixture.warning(id bigint generated always as identity primary key,target uuid not null references budget_fixture.target, version bigint not null, unique(target,version));
create table budget_fixture.data_status(target uuid primary key references budget_fixture.target, reason text not null check(reason in ('current','stale','unavailable')), last_as_of timestamptz);
create table budget_fixture.intent(id uuid primary key,target uuid not null references budget_fixture.target, state text not null check(state in ('claimed','sending','consumed','blocked')));
-- All writers of target, evidence and intent in this fixture lock target first.
-- Locks and DB time are evaluated in the same transaction as each transition.
create function budget_fixture.assess(p_target uuid) returns text language plpgsql as $$
declare t budget_fixture.target%rowtype; d budget_fixture.delegation%rowtype; g budget_fixture.target_generation%rowtype; e budget_fixture.evidence%rowtype; c budget_fixture.config%rowtype; n timestamptz; k date; stale boolean; reached boolean:=false;
begin
 select * into t from budget_fixture.target where id=p_target for update;
 if not found then return 'deferred'; end if;
 select * into c from budget_fixture.config where singleton for share;
 if not c.enabled then return 'disabled'; end if;
 if not t.running then return 'not_running'; end if;
 if t.budget is null then return 'deferred'; end if;
 if t.budget=0 then reached:=true;
 else
  select * into d from budget_fixture.delegation where connection_id=t.connection_id for share;
  select * into g from budget_fixture.target_generation where target=p_target for share;
  if not found or not coalesce(d.active,false) or d.account_id is distinct from t.account_id or d.generation is distinct from g.generation or d.grant_generation is distinct from g.grant_generation then
   insert into budget_fixture.data_status values(p_target,'unavailable',null) on conflict(target) do update set reason='unavailable',last_as_of=null; return 'deferred';
  end if;
  select * into e from budget_fixture.evidence where target=p_target for share;
  n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
  if not found or e.kind<>t.kind or e.provider_id<>t.provider_id or e.connection_id<>t.connection_id or e.account_id<>t.account_id or e.connection_generation<>g.generation or e.grant_generation<>g.grant_generation or e.day_kst<>k or not e.complete or e.currency<>'KRW' or e.observed_at>n or e.as_of>e.observed_at or e.as_of<(k::timestamp at time zone 'Asia/Seoul') then
   insert into budget_fixture.data_status values(p_target,'unavailable',null) on conflict(target) do update set reason=excluded.reason,last_as_of=excluded.last_as_of;
   return 'deferred';
  end if;
  stale:=c.max_observed_age is null or c.max_data_age is null or c.max_observed_age<=interval '0' or c.max_data_age<=interval '0' or n-e.observed_at>c.max_observed_age or n-e.as_of>c.max_data_age;
  insert into budget_fixture.data_status values(p_target,case when stale then 'stale' else 'current' end,e.as_of) on conflict(target) do update set reason=excluded.reason,last_as_of=excluded.last_as_of;
  reached:=e.spend>=t.budget;
 end if;
 if reached then
  update budget_fixture.target set running=false,version=version+1,stop_day=(clock_timestamp() at time zone 'Asia/Seoul')::date,stop_reason='budget' where id=p_target returning * into t;
  insert into budget_fixture.warning(target,version) values(p_target,t.version);
  return 'budget_reached';
 end if;
 return 'allow';
end$$;
-- data_status is the last assessment snapshot only. Consumers must use this
-- read-time projection, including when the target is already stopped.
create function budget_fixture.read_status(p_target uuid) returns jsonb language plpgsql as $$
declare t budget_fixture.target%rowtype; d budget_fixture.delegation%rowtype; g budget_fixture.target_generation%rowtype; e budget_fixture.evidence%rowtype; c budget_fixture.config%rowtype; n timestamptz; k date; stale boolean; reason text; valid_identity boolean;
begin
 select * into t from budget_fixture.target where id=p_target for share;
 if not found then return null; end if;
 select * into c from budget_fixture.config where singleton for share;
 select * into d from budget_fixture.delegation where connection_id=t.connection_id for share;
 select * into g from budget_fixture.target_generation where target=p_target for share;
 select * into e from budget_fixture.evidence where target=p_target for share;
 n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
 valid_identity:=found and coalesce(d.active,false) and d.account_id=t.account_id and d.generation=g.generation and d.grant_generation=g.grant_generation and e.connection_generation=g.generation and e.grant_generation=g.grant_generation and e.kind=t.kind and e.provider_id=t.provider_id and e.connection_id=t.connection_id and e.account_id=t.account_id and e.complete and e.currency='KRW' and e.observed_at<=n and e.as_of<=e.observed_at and e.day_kst=(e.as_of at time zone 'Asia/Seoul')::date;
 if not coalesce(valid_identity,false) or e.day_kst<>k then reason:='unavailable';
 else
  stale:=c.max_observed_age is null or c.max_data_age is null or c.max_observed_age<=interval '0' or c.max_data_age<=interval '0' or n-e.observed_at>c.max_observed_age or n-e.as_of>c.max_data_age;
  reason:=case when stale then 'stale' else 'current' end;
 end if;
 return jsonb_build_object('running',t.running,'reason',reason,'lastAsOf',case when valid_identity then e.as_of else null end,'spend',case when reason<>'unavailable' then e.spend else null end,'connectionGeneration',case when valid_identity then g.generation else null end,'grantGeneration',case when valid_identity then g.grant_generation else null end,'kstDay',k);
end$$;
create function budget_fixture.advance(p_target uuid,p_intent uuid,p_phase text) returns text language plpgsql as $$
declare result text; s text;
begin
 result:=budget_fixture.assess(p_target);
 if result<>'allow' then
  if p_phase in ('mark','consume') then update budget_fixture.intent set state='blocked' where id=p_intent and target=p_target and state in ('claimed','sending'); end if;
  return result;
 end if;
 if p_phase='claim' then insert into budget_fixture.intent values(p_intent,p_target,'claimed'); return 'allow'; end if;
 select state into s from budget_fixture.intent where id=p_intent and target=p_target for update;
 if p_phase='mark' and s='claimed' then update budget_fixture.intent set state='sending' where id=p_intent;return 'allow';end if;
 if p_phase='consume' and s='sending' then update budget_fixture.intent set state='consumed' where id=p_intent;return 'allow';end if;
 return 'deferred';
end$$;

-- Synthetic importer is a privileged server identity, not an end-user role.
-- Every importer write is serialized against the target before inspecting or
-- inserting evidence, including when there is no pre-existing evidence row.
create function budget_fixture.write_evidence(p_target uuid,p_kind text,p_provider_id text,p_connection_id uuid,p_account_id text,p_connection_generation uuid,p_grant_generation uuid,p_day date,p_spend bigint,p_observed timestamptz,p_as_of timestamptz,p_complete boolean,p_currency text)
returns boolean language plpgsql security definer set search_path=pg_catalog,budget_fixture as $$
declare t budget_fixture.target%rowtype; d budget_fixture.delegation%rowtype; g budget_fixture.target_generation%rowtype; old_e budget_fixture.evidence%rowtype;
begin
 select * into t from budget_fixture.target where id=p_target for update;
 if not found or t.kind is distinct from p_kind or t.provider_id is distinct from p_provider_id or t.connection_id is distinct from p_connection_id or t.account_id is distinct from p_account_id then return false; end if;
 select * into d from budget_fixture.delegation where connection_id=t.connection_id for share;
 select * into g from budget_fixture.target_generation where target=p_target for share;
 if not found or not coalesce(d.active,false) or d.account_id is distinct from t.account_id or d.generation is distinct from g.generation or d.grant_generation is distinct from g.grant_generation or p_connection_generation is distinct from g.generation or p_grant_generation is distinct from g.grant_generation then return false; end if;
 if p_day is null or p_spend is null or p_spend<0 or p_observed is null or p_as_of is null or p_complete is distinct from true or p_currency is distinct from 'KRW' then return false; end if;
 if p_observed>clock_timestamp() or p_as_of>p_observed or p_day<>(p_as_of at time zone 'Asia/Seoul')::date then return false; end if;
 select * into old_e from budget_fixture.evidence where target=p_target;
 if found and old_e.connection_generation=g.generation and old_e.grant_generation=g.grant_generation then
  if p_day<old_e.day_kst or p_as_of<old_e.as_of or p_observed<old_e.observed_at then return false; end if;
  -- The same provider cutoff must not silently acquire different contents.
  -- A correction requires a later as_of, regardless of its amount.
  if p_day=old_e.day_kst and p_as_of=old_e.as_of and
   (p_spend is distinct from old_e.spend or p_complete is distinct from old_e.complete or p_currency is distinct from old_e.currency) then return false; end if;
 end if;
 insert into budget_fixture.evidence(target,kind,provider_id,connection_id,account_id,connection_generation,grant_generation,day_kst,spend,observed_at,as_of,complete,currency)
 values(p_target,p_kind,p_provider_id,p_connection_id,p_account_id,p_connection_generation,p_grant_generation,p_day,p_spend,p_observed,p_as_of,p_complete,p_currency)
 on conflict(target) do update set kind=excluded.kind,provider_id=excluded.provider_id,connection_id=excluded.connection_id,account_id=excluded.account_id,connection_generation=excluded.connection_generation,grant_generation=excluded.grant_generation,day_kst=excluded.day_kst,spend=excluded.spend,observed_at=excluded.observed_at,as_of=excluded.as_of,complete=excluded.complete,currency=excluded.currency;
 return true;
end$$;
-- Synthetic authorization and restart transaction. No real account source.
create table budget_fixture.admin(id uuid primary key, active boolean not null);
create table budget_fixture.admin_session(id uuid primary key, admin_id uuid not null references budget_fixture.admin, expires_at timestamptz not null, active boolean not null);
create table budget_fixture.restart_gate(singleton boolean primary key default true check(singleton), enabled boolean not null default false);
insert into budget_fixture.restart_gate(singleton) values(true);
create table budget_fixture.restart_receipt(operation_id uuid primary key, target uuid not null, actor uuid not null, session_id uuid not null, expected_version bigint not null, reviewed_spend bigint not null, reviewed_as_of timestamptz not null, reviewed_budget bigint not null, reviewed_connection_generation uuid not null, reviewed_grant_generation uuid not null, result_version bigint not null, created_at timestamptz not null default clock_timestamp());
-- This owner-only fixture represents a server-trusted actor/session, not an API
-- exposed to browser callers. Every authority changer must acquire the same locks.
create function budget_fixture.restart(p_target uuid,p_actor uuid,p_session uuid,p_operation uuid,p_version bigint,p_spend bigint,p_as_of timestamptz,p_budget bigint,p_connection_generation uuid,p_grant_generation uuid) returns text language plpgsql as $$
declare enabled boolean; t budget_fixture.target%rowtype; d budget_fixture.delegation%rowtype; sess budget_fixture.admin_session%rowtype; a budget_fixture.admin%rowtype; e budget_fixture.evidence%rowtype; receipt budget_fixture.restart_receipt%rowtype; g budget_fixture.target_generation%rowtype; n timestamptz; k date;
begin
 if p_target is null or p_actor is null or p_session is null or p_operation is null or p_version is null or p_version<0 or p_version>=9007199254740991 or p_spend is null or p_as_of is null or p_budget is null or p_connection_generation is null or p_grant_generation is null then return 'denied'; end if;
 select r.enabled into enabled from budget_fixture.restart_gate r where singleton for share;
 if not coalesce(enabled,false) then return 'disabled'; end if;
 select * into t from budget_fixture.target where id=p_target for update; if not found then return 'denied'; end if;
 select r.enabled into enabled from budget_fixture.config r where singleton for share; if not coalesce(enabled,false) then return 'disabled'; end if;
 select * into d from budget_fixture.delegation where connection_id=t.connection_id for share; if not found then return 'denied'; end if;
 select * into g from budget_fixture.target_generation where target=p_target for share;
 if not found or not d.active or d.account_id<>t.account_id or d.generation<>g.generation or d.grant_generation<>g.grant_generation or p_connection_generation<>g.generation or p_grant_generation<>g.grant_generation then return 'denied'; end if;
 select * into a from budget_fixture.admin where id=p_actor for share; if not found or not a.active then return 'denied'; end if;
 select * into sess from budget_fixture.admin_session where id=p_session and admin_id=p_actor for share;
 n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
 if not found or not sess.active or sess.expires_at<=n then return 'denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 -- Advisory-lock waits can outlive a session; do not reuse stale auth time.
 n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
 if sess.expires_at<=n then return 'denied'; end if;
 select * into receipt from budget_fixture.restart_receipt where operation_id=p_operation;
 if found then
  if receipt.target=p_target and receipt.actor=p_actor and receipt.session_id=p_session and receipt.expected_version=p_version and receipt.reviewed_spend=p_spend and receipt.reviewed_as_of=p_as_of and receipt.reviewed_budget=p_budget and receipt.reviewed_connection_generation=p_connection_generation and receipt.reviewed_grant_generation=p_grant_generation then return 'replayed'; end if;
  return 'conflict';
 end if;
 if t.running or t.stop_reason is distinct from 'budget' or t.stop_day is null or t.stop_day>=k or t.version<>p_version or t.budget is null or t.budget<=0 or t.budget<>p_budget then return 'denied'; end if;
 select * into e from budget_fixture.evidence where target=p_target for share;
 n:=clock_timestamp();k:=(n at time zone 'Asia/Seoul')::date;
 if sess.expires_at<=n or t.stop_day>=k then return 'denied'; end if;
 if not found or e.kind<>t.kind or e.provider_id<>t.provider_id or e.connection_id<>t.connection_id or e.account_id<>t.account_id or e.connection_generation<>g.generation or e.grant_generation<>g.grant_generation or e.day_kst<>k or not e.complete or e.currency<>'KRW' or e.observed_at>n or e.as_of>e.observed_at or (e.as_of at time zone 'Asia/Seoul')::date<>k or e.spend>=t.budget or e.spend<>p_spend or e.as_of<>p_as_of then return 'denied'; end if;
 update budget_fixture.target set running=true,version=version+1,stop_day=null,stop_reason=null where id=p_target returning * into t;
 insert into budget_fixture.restart_receipt(operation_id,target,actor,session_id,expected_version,reviewed_spend,reviewed_as_of,reviewed_budget,reviewed_connection_generation,reviewed_grant_generation,result_version) values(p_operation,p_target,p_actor,p_session,p_version,p_spend,p_as_of,p_budget,p_connection_generation,p_grant_generation,t.version);
 return 'restarted';
end$$;
revoke all on all tables in schema budget_fixture from public,budget_fixture_importer;
revoke all on all functions in schema budget_fixture from public,budget_fixture_importer;
grant execute on function budget_fixture.write_evidence(uuid,text,text,uuid,text,uuid,uuid,date,bigint,timestamptz,timestamptz,boolean,text) to budget_fixture_importer;
