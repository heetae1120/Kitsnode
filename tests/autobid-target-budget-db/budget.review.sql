-- Disposable synthetic fixture only; not an operational migration.
do $$begin if current_setting('kits.autobid_isolated_fixture',true) is distinct from 'yes' then raise exception 'isolated_test_only'; end if; end$$;
create schema budget_fixture;
create role budget_fixture_importer nologin noinherit;
grant usage on schema budget_fixture to budget_fixture_importer;
create table budget_fixture.target(id uuid primary key, kind text not null check(kind in ('product','keyword')), provider_id text not null, connection_id uuid not null, account_id text not null, budget bigint check(budget between 0 and 1000000000), running boolean not null default true, version bigint not null default 0);
create table budget_fixture.evidence(target uuid primary key references budget_fixture.target, kind text not null, provider_id text not null, connection_id uuid not null, account_id text not null, day_kst date not null, spend bigint not null check(spend>=0), observed_at timestamptz not null, as_of timestamptz not null, complete boolean not null, currency text not null);
create table budget_fixture.config(singleton boolean primary key default true check(singleton), enabled boolean not null default false, max_observed_age interval, max_data_age interval);
insert into budget_fixture.config(singleton) values(true);
create table budget_fixture.warning(id bigint generated always as identity primary key,target uuid not null references budget_fixture.target, version bigint not null, unique(target,version));
create table budget_fixture.data_status(target uuid primary key references budget_fixture.target, reason text not null check(reason in ('current','stale','unavailable')), last_as_of timestamptz);
create table budget_fixture.intent(id uuid primary key,target uuid not null references budget_fixture.target, state text not null check(state in ('claimed','sending','consumed','blocked')));
-- All writers of target, evidence and intent in this fixture lock target first.
-- Locks and DB time are evaluated in the same transaction as each transition.
create function budget_fixture.assess(p_target uuid) returns text language plpgsql as $$
declare t budget_fixture.target%rowtype; e budget_fixture.evidence%rowtype; c budget_fixture.config%rowtype; n timestamptz; k date; stale boolean; reached boolean:=false;
begin
 select * into t from budget_fixture.target where id=p_target for update;
 if not found then return 'deferred'; end if;
 select * into c from budget_fixture.config where singleton for share;
 if not c.enabled then return 'disabled'; end if;
 if not t.running then return 'not_running'; end if;
 if t.budget is null then return 'deferred'; end if;
 if t.budget=0 then reached:=true;
 else
  select * into e from budget_fixture.evidence where target=p_target for share;
  n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
  if not found or e.kind<>t.kind or e.provider_id<>t.provider_id or e.connection_id<>t.connection_id or e.account_id<>t.account_id or e.day_kst<>k or not e.complete or e.currency<>'KRW' or e.observed_at>n or e.as_of>e.observed_at or e.as_of<(k::timestamp at time zone 'Asia/Seoul') then
   insert into budget_fixture.data_status values(p_target,'unavailable',null) on conflict(target) do update set reason=excluded.reason,last_as_of=excluded.last_as_of;
   return 'deferred';
  end if;
  stale:=c.max_observed_age is null or c.max_data_age is null or c.max_observed_age<=interval '0' or c.max_data_age<=interval '0' or n-e.observed_at>c.max_observed_age or n-e.as_of>c.max_data_age;
  insert into budget_fixture.data_status values(p_target,case when stale then 'stale' else 'current' end,e.as_of) on conflict(target) do update set reason=excluded.reason,last_as_of=excluded.last_as_of;
  reached:=e.spend>=t.budget;
 end if;
 if reached then
  update budget_fixture.target set running=false,version=version+1 where id=p_target returning * into t;
  insert into budget_fixture.warning(target,version) values(p_target,t.version);
  return 'budget_reached';
 end if;
 return 'allow';
end$$;
-- data_status is the last assessment snapshot only. Consumers must use this
-- read-time projection, including when the target is already stopped.
create function budget_fixture.read_status(p_target uuid) returns jsonb language plpgsql as $$
declare t budget_fixture.target%rowtype; e budget_fixture.evidence%rowtype; c budget_fixture.config%rowtype; n timestamptz; k date; stale boolean; reason text; valid_identity boolean;
begin
 select * into t from budget_fixture.target where id=p_target for share;
 if not found then return null; end if;
 select * into c from budget_fixture.config where singleton for share;
 select * into e from budget_fixture.evidence where target=p_target for share;
 n:=clock_timestamp(); k:=(n at time zone 'Asia/Seoul')::date;
 valid_identity:=found and e.kind=t.kind and e.provider_id=t.provider_id and e.connection_id=t.connection_id and e.account_id=t.account_id and e.complete and e.currency='KRW' and e.observed_at<=n and e.as_of<=e.observed_at and e.day_kst=(e.as_of at time zone 'Asia/Seoul')::date;
 if not coalesce(valid_identity,false) or e.day_kst<>k then reason:='unavailable';
 else
  stale:=c.max_observed_age is null or c.max_data_age is null or c.max_observed_age<=interval '0' or c.max_data_age<=interval '0' or n-e.observed_at>c.max_observed_age or n-e.as_of>c.max_data_age;
  reason:=case when stale then 'stale' else 'current' end;
 end if;
 return jsonb_build_object('running',t.running,'reason',reason,'lastAsOf',case when valid_identity then e.as_of else null end,'spend',case when reason<>'unavailable' then e.spend else null end,'kstDay',k);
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
create function budget_fixture.write_evidence(p_target uuid,p_kind text,p_provider_id text,p_connection_id uuid,p_account_id text,p_day date,p_spend bigint,p_observed timestamptz,p_as_of timestamptz,p_complete boolean,p_currency text)
returns boolean language plpgsql security definer set search_path=pg_catalog,budget_fixture as $$
declare t budget_fixture.target%rowtype; old_e budget_fixture.evidence%rowtype;
begin
 select * into t from budget_fixture.target where id=p_target for update;
 if not found or t.kind is distinct from p_kind or t.provider_id is distinct from p_provider_id or t.connection_id is distinct from p_connection_id or t.account_id is distinct from p_account_id then return false; end if;
 if p_day is null or p_spend is null or p_spend<0 or p_observed is null or p_as_of is null or p_complete is distinct from true or p_currency is distinct from 'KRW' then return false; end if;
 if p_observed>clock_timestamp() or p_as_of>p_observed or p_day<>(p_as_of at time zone 'Asia/Seoul')::date then return false; end if;
 select * into old_e from budget_fixture.evidence where target=p_target;
 if found then
  if p_day<old_e.day_kst or p_as_of<old_e.as_of or p_observed<old_e.observed_at then return false; end if;
  -- The same provider cutoff must not silently acquire different contents.
  -- A correction requires a later as_of, regardless of its amount.
  if p_day=old_e.day_kst and p_as_of=old_e.as_of and
   (p_spend is distinct from old_e.spend or p_complete is distinct from old_e.complete or p_currency is distinct from old_e.currency) then return false; end if;
 end if;
 insert into budget_fixture.evidence(target,kind,provider_id,connection_id,account_id,day_kst,spend,observed_at,as_of,complete,currency)
 values(p_target,p_kind,p_provider_id,p_connection_id,p_account_id,p_day,p_spend,p_observed,p_as_of,p_complete,p_currency)
 on conflict(target) do update set kind=excluded.kind,provider_id=excluded.provider_id,connection_id=excluded.connection_id,account_id=excluded.account_id,day_kst=excluded.day_kst,spend=excluded.spend,observed_at=excluded.observed_at,as_of=excluded.as_of,complete=excluded.complete,currency=excluded.currency;
 return true;
end$$;
revoke all on all tables in schema budget_fixture from public,budget_fixture_importer;
revoke all on all functions in schema budget_fixture from public,budget_fixture_importer;
grant execute on function budget_fixture.write_evidence(uuid,text,text,uuid,text,date,bigint,timestamptz,timestamptz,boolean,text) to budget_fixture_importer;
