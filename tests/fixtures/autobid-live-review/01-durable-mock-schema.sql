-- INDEPENDENT MOCK-ONLY MIGRATION CANDIDATE. NOT APPROVED FOR HOSTED DB.
-- Depends on real authorization, disconnect and withdrawal lifecycle review.
-- No bid-write API; no automatic expiry. Existing production data is untouched.
create schema kits_autobid_durable_candidate;
revoke all on schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;
create table kits_autobid_durable_candidate.scope (
 id uuid primary key, owner_id uuid not null, connection_id uuid not null unique,
 customer_id text not null, connection_revision bigint not null,
 campaign_id text not null, group_id text not null, product_id text not null,
 policy_version text not null check(policy_version='mock-only-v1'),
 policy_hash text not null check(policy_hash='0000000000000000000000000000000000000000000000000000000000000000'),
 consent boolean not null default false, running boolean not null default false,
 rule_revision bigint not null check(rule_revision>=0), execution text not null default 'mock' check(execution='mock')
);
-- Revision also advances on stop/revoke, so it cannot prove a rule was saved.
alter table kits_autobid_durable_candidate.scope add column rule_configured boolean not null default false;
create table kits_autobid_durable_candidate.claim (
 id uuid primary key,scope_id uuid not null references kits_autobid_durable_candidate.scope(id),
 rule_revision bigint not null,slot_ms bigint not null, state text not null check(state in ('claimed','recorded')),
 unique(scope_id,slot_ms)
);
create table kits_autobid_durable_candidate.result (
 claim_id uuid primary key references kits_autobid_durable_candidate.claim(id),
 result jsonb not null check(result='{"status":"shadow_only","execution":"disabled"}'::jsonb)
);
create table kits_autobid_durable_candidate.retained_scope(id uuid primary key,owner_pseudonym uuid not null);
create table kits_autobid_durable_candidate.retained_claim (
 id uuid primary key,retained_scope_id uuid not null references kits_autobid_durable_candidate.retained_scope(id), actor_pseudonym uuid not null,
 rule_revision bigint not null,slot_ms bigint not null,state text not null,
 result jsonb
);
alter table kits_autobid_durable_candidate.scope add column control_version bigint not null default 0,
 add column min_bid int not null default 50,add column max_bid int not null default 100000,
 add column max_change int not null default 10,add column reference_bid int not null default 600;
create table kits_autobid_durable_candidate.operator(user_id uuid primary key,active boolean not null default false);
create table kits_autobid_durable_candidate.operation(id uuid primary key,actor_id uuid not null,scope_id uuid not null references kits_autobid_durable_candidate.scope(id),action text not null,payload jsonb not null,result boolean not null,created_at timestamptz not null default clock_timestamp());
create table kits_autobid_durable_candidate.retained_operation(id uuid primary key,retained_scope_id uuid not null references kits_autobid_durable_candidate.retained_scope(id),actor_pseudonym uuid not null,action text not null,result boolean not null,created_at timestamptz not null);
alter table kits_autobid_durable_candidate.scope enable row level security;
alter table kits_autobid_durable_candidate.claim enable row level security;
alter table kits_autobid_durable_candidate.result enable row level security;
alter table kits_autobid_durable_candidate.retained_claim enable row level security;
alter table kits_autobid_durable_candidate.retained_scope enable row level security;
alter table kits_autobid_durable_candidate.operator enable row level security;
alter table kits_autobid_durable_candidate.operation enable row level security;
alter table kits_autobid_durable_candidate.retained_operation enable row level security;
revoke all on all tables in schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;

-- Each caller holds these locks until its own claim/result transaction commits.
-- Candidate owner auth -> actual connection -> policy/scope order matches the
-- tested withdrawal and disconnect order. Session/operator locking is a
-- separate unresolved issue for the member-control adapter.
create function kits_autobid_durable_candidate.guard(p_scope uuid,p_revision bigint,p_slot bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype; now_ms bigint; owner uuid;
begin
 if p_scope is null or p_revision is null or p_slot is null or p_slot<0 or p_slot%3600000<>0 then return false;end if;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;
 if owner is null then return false;end if;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[owner]) then return false;end if;
 perform 1 from auth.users where id=owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return false;end if;
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update;
 if not found or a.status<>'read_connected' then return false;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000);
 if not found or s.connection_id<>a.id or s.customer_id is distinct from a.customer_id or s.connection_revision is distinct from a.revision or not(s.running and s.consent) or s.execution<>'mock' or s.rule_revision<>p_revision or s.policy_version<>'mock-only-v1' or s.policy_hash<>'0000000000000000000000000000000000000000000000000000000000000000' or now_ms<p_slot or now_ms>=p_slot+3600000 then return false;end if;
 return true;
end $$;
-- The existing member-deletion reservation uses this per-member advisory lock
-- before setting deletion_access_blocks. Acquire identical locks in stable
-- UUID order before any auth row lock, then fail closed while reserved.
create function kits_autobid_durable_candidate.lock_unreserved_members(p_members uuid[]) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare member uuid;
begin
 if p_members is null or cardinality(p_members)=0 or array_position(p_members,null) is not null then return false;end if;
 for member in select distinct v from unnest(p_members) v order by v loop
  perform pg_advisory_xact_lock(hashtextextended(member::text,0));
 end loop;
 return not exists(select 1 from kitsnode_member_private.deletion_access_blocks b where b.subject_id=any(p_members));
end $$;
create function kits_autobid_durable_candidate.claim_once(p_id uuid,p_scope uuid,p_revision bigint,p_slot bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_id is null or not kits_autobid_durable_candidate.guard(p_scope,p_revision,p_slot) then return false;end if;
 insert into kits_autobid_durable_candidate.claim values(p_id,p_scope,p_revision,p_slot,'claimed') on conflict do nothing;
 return found;
end $$;
create function kits_autobid_durable_candidate.append_result(p_id uuid,p_scope uuid,p_revision bigint,p_slot bigint,p_result jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_result is distinct from '{"status":"shadow_only","execution":"disabled"}'::jsonb or not kits_autobid_durable_candidate.guard(p_scope,p_revision,p_slot) then return false;end if;
 perform 1 from kits_autobid_durable_candidate.claim where id=p_id and scope_id=p_scope and rule_revision=p_revision and slot_ms=p_slot and state='claimed' for update;
 if not found then return false;end if;
 insert into kits_autobid_durable_candidate.result values(p_id,p_result);
 update kits_autobid_durable_candidate.claim set state='recorded' where id=p_id;return true;
end $$;
revoke all on all functions in schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;

-- Private control candidate: no grants or HTTP wrapper yet. The actor comes
-- only from a verified PostgREST JWT. Lock both user rows in UUID order before
-- the session, connection and scope; withdrawal starts with the owner row.
create function kits_autobid_durable_candidate.control(p_operation uuid,p_scope uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();owner uuid; sid uuid; s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype; op kits_autobid_durable_candidate.operation%rowtype; allowed boolean:=false; n int;
begin
 if actor is null or p_operation is null or p_scope is null or p_action not in ('consent','save','start','stop','revoke') or jsonb_typeof(p_payload)<>'object' then return null;end if;
 -- Reject unsupported or noncanonical input BEFORE recording any result.
 -- This prevents arbitrary strings or hidden identifiers entering the ledger.
 if p_action='consent' then
  if p_payload-ARRAY['accepted','policyVersion','policyHash','expectedControlVersion']<>'{}'::jsonb or not(p_payload ?& ARRAY['accepted','policyVersion','policyHash','expectedControlVersion']) or jsonb_typeof(p_payload->'accepted') is distinct from 'boolean' or p_payload->>'policyVersion' is distinct from 'mock-only-v1' or p_payload->>'policyHash' is distinct from '0000000000000000000000000000000000000000000000000000000000000000' or jsonb_typeof(p_payload->'expectedControlVersion') is distinct from 'number' or p_payload->>'expectedControlVersion' !~ '^(0|[1-9][0-9]{0,17})$' then return null;end if;
 elsif p_action='save' then
  if p_payload-ARRAY['minBid','maxBid','maxChange','referenceBid','expectedVersion','expectedControlVersion']<>'{}'::jsonb or not(p_payload ?& ARRAY['minBid','maxBid','maxChange','referenceBid','expectedVersion','expectedControlVersion']) or exists(select 1 from jsonb_each(p_payload) e where e.key<>'expectedVersion' and (jsonb_typeof(e.value)<>'number' or (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,17})$')) or (p_payload->'expectedVersion'<>'null'::jsonb and (jsonb_typeof(p_payload->'expectedVersion')<>'number' or p_payload->>'expectedVersion' !~ '^(0|[1-9][0-9]{0,17})$')) then return null;end if;
 elsif p_action='start' then
  if p_payload-ARRAY['expectedControlVersion']<>'{}'::jsonb or not(p_payload ? 'expectedControlVersion') or jsonb_typeof(p_payload->'expectedControlVersion')<>'number' or p_payload->>'expectedControlVersion' !~ '^(0|[1-9][0-9]{0,17})$' then return null;end if;
 elsif p_payload<>'{}'::jsonb then return null;
 end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;if owner is null then return null;end if;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[actor,owner]) then return null;end if;
 perform 1 from auth.users where id in (actor,owner) order by id for update;
 select count(*) into n from auth.users where id in (actor,owner) and deleted_at is null and aud='authenticated' and coalesce(is_anonymous,false)=false and (banned_until is null or banned_until<=clock_timestamp());
 if n<>(case when actor=owner then 1 else 2 end) then return null;end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update;if not found then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_operation::text,0));
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update;
 if not found then return null;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update;if not found then return null;end if;
 select * into op from kits_autobid_durable_candidate.operation where id=p_operation for update;
 if found then if op.actor_id<>actor or op.scope_id<>p_scope or op.action<>p_action or op.payload<>p_payload then return null;end if;return jsonb_build_object('result',op.result);end if;
 if p_action in ('consent','save','start') and (a.status<>'read_connected' or a.customer_id is distinct from s.customer_id or a.revision is distinct from s.connection_revision) then return null;end if;
 if p_action='consent' and actor=owner and p_payload-ARRAY['accepted','policyVersion','policyHash','expectedControlVersion']='{}'::jsonb and p_payload->>'accepted'='true' and p_payload->>'policyVersion'=s.policy_version and p_payload->>'policyHash'=s.policy_hash and (p_payload->>'expectedControlVersion')::bigint=s.control_version then
  update kits_autobid_durable_candidate.scope set consent=true,control_version=control_version+1 where id=p_scope;allowed:=true;
 elsif p_action='save' and actor=owner and s.consent and not s.running and p_payload-ARRAY['minBid','maxBid','maxChange','referenceBid','expectedControlVersion','expectedVersion']='{}'::jsonb and p_payload ? 'expectedVersion' and ((p_payload->'expectedVersion'='null'::jsonb and not s.rule_configured) or (p_payload->>'expectedVersion')::bigint=s.rule_revision) and (p_payload->>'expectedControlVersion')::bigint=s.control_version and (p_payload->>'minBid')::int between 50 and 100000 and (p_payload->>'maxBid')::int between 50 and 100000 and (p_payload->>'maxChange')::int between 10 and 100000 and (p_payload->>'referenceBid')::int between 50 and 100000 and (p_payload->>'minBid')::int<=(p_payload->>'maxBid')::int and (p_payload->>'minBid')::int%10=0 and (p_payload->>'maxBid')::int%10=0 and (p_payload->>'maxChange')::int%10=0 and (p_payload->>'referenceBid')::int%10=0 then
  update kits_autobid_durable_candidate.scope set min_bid=(p_payload->>'minBid')::int,max_bid=(p_payload->>'maxBid')::int,max_change=(p_payload->>'maxChange')::int,reference_bid=(p_payload->>'referenceBid')::int,rule_configured=true,rule_revision=rule_revision+1,control_version=control_version+1 where id=p_scope;allowed:=true;
 elsif p_action='start' and p_payload-ARRAY['expectedControlVersion']='{}'::jsonb and (p_payload->>'expectedControlVersion')::bigint=s.control_version and s.consent and s.rule_configured and not s.running and exists(select 1 from kits_autobid_durable_candidate.operator where user_id=actor and active) then
  update kits_autobid_durable_candidate.scope set running=true,rule_revision=rule_revision+1,control_version=control_version+1 where id=p_scope;allowed:=true;
 elsif p_action='stop' and p_payload='{}'::jsonb and (actor=owner or exists(select 1 from kits_autobid_durable_candidate.operator where user_id=actor and active)) then
  update kits_autobid_durable_candidate.scope set running=false,rule_revision=rule_revision+1,control_version=control_version+1 where id=p_scope;allowed:=true;
 elsif p_action='revoke' and actor=owner and p_payload='{}'::jsonb then
  update kits_autobid_durable_candidate.scope set consent=false,running=false,rule_revision=rule_revision+1,control_version=control_version+1 where id=p_scope;allowed:=true;
 end if;
 insert into kits_autobid_durable_candidate.operation(id,actor_id,scope_id,action,payload,result) values(p_operation,actor,p_scope,p_action,p_payload,allowed);
 return jsonb_build_object('result',allowed);
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end $$;
revoke all on function kits_autobid_durable_candidate.control(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;

create function kits_autobid_durable_candidate.read_status(p_connection uuid,p_owner uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sid uuid; s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype;n int; stale boolean;
begin
 if actor is null or p_owner is null or p_connection is null then return null;end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[actor,p_owner]) then return null;end if;
 perform 1 from auth.users where id in(actor,p_owner) order by id for update;
 select count(*) into n from auth.users where id in(actor,p_owner) and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp());
 if n<>(case when actor=p_owner then 1 else 2 end) then return null;end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update;if not found then return null;end if;
 if actor<>p_owner and not exists(select 1 from kits_autobid_durable_candidate.operator where user_id=actor and active) then return null;end if;
 select * into a from kitsnode_ads_private.connections where id=p_connection and user_id=p_owner for update;
 select * into s from kits_autobid_durable_candidate.scope where connection_id=p_connection and owner_id=p_owner for update;if not found then return null;end if;
 stale:=a.id is null or a.status<>'read_connected' or a.customer_id is distinct from s.customer_id or a.revision is distinct from s.connection_revision;
 if not s.rule_configured then return jsonb_build_object('found',false,'consent',s.consent,'controlVersion',s.control_version);end if;
 return jsonb_build_object('found',true,'ruleId',s.id,'revision',s.rule_revision,'controlVersion',s.control_version,'state',case when s.running then 'running' else 'stopped' end,'consent',s.consent,'unresolved',stale,'minBid',s.min_bid,'maxBid',s.max_bid,'maxChange',s.max_change,'referenceBid',s.reference_bid);
exception when invalid_text_representation then return null;
end $$;
create function kits_autobid_durable_candidate.read_operation(p_operation uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();sid uuid;op kits_autobid_durable_candidate.operation%rowtype;scope_id uuid;
begin
 if actor is null or p_operation is null then return null;end if;
 sid:=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[actor]) then return null;end if;
 perform 1 from auth.users where id=actor and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return null;end if;
 perform 1 from auth.sessions where id=sid and user_id=actor and (not_after is null or not_after>clock_timestamp()) for update;if not found then return null;end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_operation::text,0));
 select o.scope_id into scope_id from kits_autobid_durable_candidate.operation o where o.id=p_operation and o.actor_id=actor;
 if not found then return jsonb_build_object('state','unknown');end if;
 perform 1 from kits_autobid_durable_candidate.scope where id=scope_id for update;
 if not found then return null;end if;
 select * into op from kits_autobid_durable_candidate.operation where id=p_operation and actor_id=actor;
 if not found then return jsonb_build_object('state','unknown');end if;
 return jsonb_build_object('state','completed','result',op.result);
exception when invalid_text_representation then return null;
end $$;
revoke all on all functions in schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;

-- Explicit narrow PostgREST endpoints for isolated testing only. No service
-- role shortcut and no read/write access to private tables or helper functions.
create function public.autobid_durable_candidate_control(p_operation uuid,p_scope uuid,p_action text,p_payload jsonb) returns jsonb language sql security definer set search_path=pg_catalog as $$select kits_autobid_durable_candidate.control(p_operation,p_scope,p_action,p_payload)$$;
create function public.autobid_durable_candidate_status(p_connection uuid,p_owner uuid) returns jsonb language sql security definer set search_path=pg_catalog as $$select kits_autobid_durable_candidate.read_status(p_connection,p_owner)$$;
create function public.autobid_durable_candidate_operation(p_operation uuid) returns jsonb language sql security definer set search_path=pg_catalog as $$select kits_autobid_durable_candidate.read_operation(p_operation)$$;
revoke all on function public.autobid_durable_candidate_control(uuid,uuid,text,jsonb),public.autobid_durable_candidate_status(uuid,uuid),public.autobid_durable_candidate_operation(uuid) from public,anon,service_role;
grant execute on function public.autobid_durable_candidate_control(uuid,uuid,text,jsonb),public.autobid_durable_candidate_status(uuid,uuid),public.autobid_durable_candidate_operation(uuid) to authenticated;

-- Trusted server can only compare a pre-provisioned fixed target; this never
-- creates or changes a binding and cannot grant a user access to a scope.
create function public.autobid_durable_candidate_target_check(p_scope uuid,p_owner uuid,p_connection uuid,p_customer text,p_revision bigint,p_campaign text,p_group text,p_product text) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare a kitsnode_ads_private.connections%rowtype;
begin
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[p_owner]) then return false;end if;
 perform 1 from auth.users where id=p_owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return false;end if;
 select * into a from kitsnode_ads_private.connections where id=p_connection and user_id=p_owner for update;
 if not found or a.status<>'read_connected' or a.customer_id is distinct from p_customer or a.revision is distinct from p_revision then return false;end if;
 perform 1 from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=p_owner and connection_id=p_connection and customer_id=p_customer and connection_revision=p_revision and campaign_id=p_campaign and group_id=p_group and product_id=p_product for update;
 return found;
end $$;
revoke all on function public.autobid_durable_candidate_target_check(uuid,uuid,uuid,text,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.autobid_durable_candidate_target_check(uuid,uuid,uuid,text,bigint,text,text,text) to service_role;

-- Service-only initial provisioning after the server has verified the fixed
-- owner-scoped catalog. It never changes an existing scope or accepts a
-- browser-selected target. Calling this alone does not prove catalog origin.
create function public.autobid_durable_candidate_provision(p_scope uuid,p_owner uuid,p_connection uuid,p_customer text,p_revision bigint,p_campaign text,p_group text,p_product text) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare a kitsnode_ads_private.connections%rowtype;
begin
 if p_scope is null or p_owner is null or p_connection is null or p_customer is null or p_revision is null or p_campaign is null or p_group is null or p_product is null or p_campaign !~ '^cmp-[A-Za-z0-9-]{1,100}$' or p_group !~ '^grp-[A-Za-z0-9-]{1,100}$' or p_product !~ '^nad-[A-Za-z0-9-]{1,100}$' then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('kits_autobid_durable_candidate.scope:'||p_scope::text,0));
 if not kits_autobid_durable_candidate.lock_unreserved_members(array[p_owner]) then return false;end if;
 perform 1 from auth.users where id=p_owner and deleted_at is null and aud='authenticated' and not coalesce(is_anonymous,false) and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return false;end if;
 select * into a from kitsnode_ads_private.connections where id=p_connection and user_id=p_owner for update;
 if not found or a.status<>'read_connected' or a.customer_id is distinct from p_customer or a.revision is distinct from p_revision then return false;end if;
 insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision) values(p_scope,p_owner,p_connection,p_customer,p_revision,p_campaign,p_group,p_product,'mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',0) on conflict do nothing;
 return found;
end $$;
revoke all on function public.autobid_durable_candidate_provision(uuid,uuid,uuid,text,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.autobid_durable_candidate_provision(uuid,uuid,uuid,text,bigint,text,text,text) to service_role;
