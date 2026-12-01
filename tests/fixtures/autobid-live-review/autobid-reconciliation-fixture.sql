-- ISOLATED TEST ONLY: evidence does not resolve an uncertain intent.
-- Simulated persisted send timestamp. Production must record it atomically
-- with mark-sending and never allow callers to replace it.
alter table kits_autobid_durable_candidate.window_intent_fixture add column sent_at_ms bigint;
-- Marks a synthetic send and timestamps its intent in the same transaction.
-- NOT a production API; existing fixtures provide synthetic consent only.
create function kits_autobid_durable_candidate.synthetic_mark_timestamped(p_id uuid,p_scope uuid,p_claim uuid,p_rev bigint,p_tick bigint,p_before int,p_after int,p_window jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not kits_autobid_durable_candidate.synthetic_live_mark_sending(p_id,p_scope,p_claim,p_rev,p_tick,p_before,p_after,p_window) then return false;end if;
 update kits_autobid_durable_candidate.window_intent_fixture set sent_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint where id=p_id and scope_id=p_scope and state='sending' and sent_at_ms is null;
 if not found then raise exception 'synthetic timestamp invariant';end if;
 return true;
end $$;
revoke all on function kits_autobid_durable_candidate.synthetic_mark_timestamped(uuid,uuid,uuid,bigint,bigint,int,int,jsonb) from public,anon,authenticated,service_role;
create table kits_autobid_durable_candidate.reconciliation_observation_fixture(
 id uuid primary key, intent_id uuid not null references kits_autobid_durable_candidate.window_intent_fixture(id),
 observed_bid integer not null, observed_at_ms bigint not null,
 comparison text not null check(comparison in ('matches_before','matches_proposed','different'))
);
alter table kits_autobid_durable_candidate.reconciliation_observation_fixture enable row level security;
revoke all on kits_autobid_durable_candidate.reconciliation_observation_fixture from public,anon,authenticated,service_role;

create function public.autobid_test_record_observation(p_id uuid,p_intent uuid,p_bid integer,p_observed_ms bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare i kits_autobid_durable_candidate.window_intent_fixture%rowtype; prior kits_autobid_durable_candidate.reconciliation_observation_fixture%rowtype; owner uuid; scope_id uuid;now_ms bigint; comparison text;
begin
 if p_id is null or p_intent is null or p_bid is null or p_observed_ms is null or p_bid not between 50 and 100000 or p_bid%10<>0 then return false;end if;
 select s.owner_id,s.id into owner,scope_id from kits_autobid_durable_candidate.scope s join kits_autobid_durable_candidate.window_intent_fixture x on x.scope_id=s.id where x.id=p_intent;
 if owner is null or not kits_autobid_durable_candidate.lock_unreserved_members(array[owner]) then return false;end if;
 perform 1 from auth.users where id=owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return false;end if;
 perform 1 from kits_autobid_durable_candidate.scope where id=scope_id and owner_id=owner for update;if not found then return false;end if;
 select * into i from kits_autobid_durable_candidate.window_intent_fixture where id=p_intent for update;
 if not found or i.scope_id<>scope_id or i.state<>'unconfirmed' or i.proposed_bid is null or i.sent_at_ms is null or i.sent_at_ms<=0 then return false;end if;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000);
 if p_observed_ms>now_ms or p_observed_ms<now_ms-30000 or p_observed_ms<i.sent_at_ms then return false;end if;
 comparison:=case when p_bid=i.proposed_bid then 'matches_proposed' when p_bid=i.before_bid then 'matches_before' else 'different' end;
 insert into kits_autobid_durable_candidate.reconciliation_observation_fixture values(p_id,p_intent,p_bid,p_observed_ms,comparison) on conflict do nothing;
 if found then return true;end if;
 select * into prior from kits_autobid_durable_candidate.reconciliation_observation_fixture where id=p_id;
 return found and prior.intent_id=p_intent and prior.observed_bid=p_bid and prior.observed_at_ms=p_observed_ms and prior.comparison=comparison;
end $$;
revoke all on function public.autobid_test_record_observation(uuid,uuid,integer,bigint) from public,anon,authenticated;
grant execute on function public.autobid_test_record_observation(uuid,uuid,integer,bigint) to service_role;

-- The fixture keeps an operator review event; it does not resolve or resume.
-- The operator table is synthetic: production must use the authoritative
-- registry under its own lock and a separately reviewed authorization path.
create table kits_autobid_durable_candidate.reconciliation_review_fixture(
 id uuid primary key, intent_id uuid not null references kits_autobid_durable_candidate.window_intent_fixture(id),
 observation_id uuid not null references kits_autobid_durable_candidate.reconciliation_observation_fixture(id),
 actor_id uuid not null, conclusion text not null check(conclusion in ('matches_before','matches_proposed','different','cannot_determine')),
 created_at timestamptz not null default clock_timestamp()
);
alter table kits_autobid_durable_candidate.reconciliation_review_fixture enable row level security;
revoke all on kits_autobid_durable_candidate.reconciliation_review_fixture from public,anon,authenticated,service_role;
create function public.autobid_test_review_observation(p_id uuid,p_intent uuid,p_observation uuid,p_conclusion text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();owner uuid;sid uuid;v_state text;prior kits_autobid_durable_candidate.reconciliation_review_fixture%rowtype;
begin
 if actor is null or p_id is null or p_intent is null or p_observation is null or p_conclusion is null or p_conclusion not in ('matches_before','matches_proposed','different','cannot_determine') then return false;end if;
 select s.owner_id into owner from kits_autobid_durable_candidate.window_intent_fixture i join kits_autobid_durable_candidate.scope s on s.id=i.scope_id where i.id=p_intent;
 if owner is null or not kits_autobid_durable_candidate.lock_unreserved_members(array[actor,owner]) then return false;end if;
 perform 1 from auth.users where id in(actor,owner) and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) order by id for update;
 if (select count(*) from auth.users where id in(actor,owner) and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()))<>(case when actor=owner then 1 else 2 end) then return false;end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update;if not found then return false;end if;
 perform 1 from kits_autobid_durable_candidate.operator where user_id=actor and active for update;if not found then return false;end if;
 perform 1 from kits_autobid_durable_candidate.scope s join kits_autobid_durable_candidate.window_intent_fixture i on i.scope_id=s.id where i.id=p_intent and s.owner_id=owner for update of s;if not found then return false;end if;
 select state into v_state from kits_autobid_durable_candidate.window_intent_fixture where id=p_intent for update;
 if v_state<>'unconfirmed' then return false;end if;
 perform 1 from kits_autobid_durable_candidate.reconciliation_observation_fixture where id=p_observation and intent_id=p_intent and (comparison=p_conclusion or p_conclusion='cannot_determine');if not found then return false;end if;
 insert into kits_autobid_durable_candidate.reconciliation_review_fixture(id,intent_id,observation_id,actor_id,conclusion) values(p_id,p_intent,p_observation,actor,p_conclusion) on conflict do nothing;
 if found then return true;end if;
 select * into prior from kits_autobid_durable_candidate.reconciliation_review_fixture where id=p_id;
 return found and prior.intent_id=p_intent and prior.observation_id=p_observation and prior.actor_id=actor and prior.conclusion=p_conclusion;
exception when invalid_text_representation then return false;
end $$;
revoke all on function public.autobid_test_review_observation(uuid,uuid,uuid,text) from public,anon,service_role;
grant execute on function public.autobid_test_review_observation(uuid,uuid,uuid,text) to authenticated;

-- Candidate-only retention sketch. The enclosing withdrawal transaction must
-- lock all affected members/scopes first; this function is not exposed.
create table kits_autobid_durable_candidate.reconciliation_retained_fixture(
 id uuid primary key, actor_pseudonym uuid not null, conclusion text not null,
 comparison text not null, created_at timestamptz not null
);
create table kits_autobid_durable_candidate.reconciliation_retained_observation_fixture(
 id uuid primary key, observed_bid integer not null, observed_at_ms bigint not null, comparison text not null
);
alter table kits_autobid_durable_candidate.reconciliation_retained_fixture enable row level security;
alter table kits_autobid_durable_candidate.reconciliation_retained_observation_fixture enable row level security;
revoke all on kits_autobid_durable_candidate.reconciliation_retained_fixture from public,anon,authenticated,service_role;
revoke all on kits_autobid_durable_candidate.reconciliation_retained_observation_fixture from public,anon,authenticated,service_role;
create function kits_autobid_durable_candidate.archive_reconciliation_fixture(p_scope uuid,p_subject uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_scope is null or p_subject is null then raise exception 'invalid input';end if;
 -- Cross-scope reviews retain their scope, but lose the withdrawing actor ID.
 update kits_autobid_durable_candidate.reconciliation_review_fixture r set actor_id=gen_random_uuid() where r.actor_id=p_subject and not exists(select 1 from kits_autobid_durable_candidate.window_intent_fixture i where i.id=r.intent_id and i.scope_id=p_scope);
 insert into kits_autobid_durable_candidate.reconciliation_retained_fixture(id,actor_pseudonym,conclusion,comparison,created_at)
  select r.id,gen_random_uuid(),r.conclusion,o.comparison,r.created_at from kits_autobid_durable_candidate.reconciliation_review_fixture r join kits_autobid_durable_candidate.reconciliation_observation_fixture o on o.id=r.observation_id join kits_autobid_durable_candidate.window_intent_fixture i on i.id=r.intent_id where i.scope_id=p_scope;
 insert into kits_autobid_durable_candidate.reconciliation_retained_observation_fixture(id,observed_bid,observed_at_ms,comparison)
  select o.id,o.observed_bid,o.observed_at_ms,o.comparison from kits_autobid_durable_candidate.reconciliation_observation_fixture o join kits_autobid_durable_candidate.window_intent_fixture i on i.id=o.intent_id where i.scope_id=p_scope;
 delete from kits_autobid_durable_candidate.reconciliation_review_fixture where intent_id in(select id from kits_autobid_durable_candidate.window_intent_fixture where scope_id=p_scope);
 delete from kits_autobid_durable_candidate.reconciliation_observation_fixture where intent_id in(select id from kits_autobid_durable_candidate.window_intent_fixture where scope_id=p_scope);
end $$;
revoke all on function kits_autobid_durable_candidate.archive_reconciliation_fixture(uuid,uuid) from public,anon,authenticated,service_role;
