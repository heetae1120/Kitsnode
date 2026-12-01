-- ISOLATED FIXTURE ONLY: mock claims, no live writer or operational grants.
-- Unlike the hourly claim, a minute bucket allows a new window within an hour.
-- `_at` helpers have test-clock parameters and must NEVER be exposed to clients.
create table kits_autobid_durable_candidate.timed_claim_fixture (
 id uuid primary key, scope_id uuid not null references kits_autobid_durable_candidate.scope(id),
 rule_revision bigint not null, tick_ms bigint not null, window_start_ms bigint not null,
 window_end_ms bigint not null, window_data jsonb not null,
 state text not null check(state in ('claimed','recorded')),
 unique(scope_id,tick_ms)
);
alter table kits_autobid_durable_candidate.timed_claim_fixture enable row level security;
revoke all on kits_autobid_durable_candidate.timed_claim_fixture from public,anon,authenticated,service_role;

create function kits_autobid_durable_candidate.timed_window_fixture_at(p_scope uuid,p_revision bigint,p_tick bigint,p_now timestamptz) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype; owner uuid; local_now timestamp; dow int; minute_day int; n bigint; w jsonb; day_start bigint;
begin
 if p_scope is null or p_revision is null or p_tick is null or p_tick<0 or p_tick%60000<>0 or p_now is null then return null;end if;
 n:=floor(extract(epoch from p_now)*1000);if n<p_tick or n>=p_tick+60000 then return null;end if;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;if owner is null then return null;end if;
 -- Match the existing withdrawal reservation protocol. Take the same lock
 -- before user/connection/scope locks so a concurrent reservation commits
 -- before we decide whether a new intent is permitted.
 perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
 if exists(select 1 from kitsnode_member_private.deletion_access_blocks where subject_id=owner) then return null;end if;
 perform 1 from auth.users where id=owner and aud='authenticated' and not coalesce(is_anonymous,false) and deleted_at is null and (banned_until is null or banned_until<=p_now) for update;if not found then return null;end if;
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update;
 if not found or a.status<>'read_connected' then return null;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update;
 if not found or a.id<>s.connection_id or a.customer_id is distinct from s.customer_id or a.revision is distinct from s.connection_revision or not(s.running and s.consent and s.rule_configured) or s.execution<>'mock' or s.rule_revision<>p_revision or s.timed_strategy->>'timezone' is distinct from 'Asia/Seoul' or s.timed_strategy->>'version' is distinct from '1' or jsonb_typeof(s.timed_strategy->'windows') is distinct from 'array' then return null;end if;
 local_now:=p_now at time zone 'Asia/Seoul';dow:=extract(isodow from local_now)::int-1;minute_day:=extract(hour from local_now)::int*60+extract(minute from local_now)::int;
 if (select count(*) from jsonb_array_elements(s.timed_strategy->'windows') x where (x->>'day')::int=dow and (x->>'startMinute')::int<=minute_day and minute_day<(x->>'endMinute')::int)<>1 then return null;end if;
 select x into w from jsonb_array_elements(s.timed_strategy->'windows') x where (x->>'day')::int=dow and (x->>'startMinute')::int<=minute_day and minute_day<(x->>'endMinute')::int;
 if (w->>'pcRank')::int not between 1 and 3 or (w->>'mobileRank')::int not between 1 and 4 or (w->>'maxBid')::int not between s.min_bid and s.max_bid or (w->>'maxBid')::int%10<>0 then return null;end if;
 day_start:=floor(extract(epoch from (date_trunc('day',local_now) at time zone 'Asia/Seoul'))*1000);
 return jsonb_build_object('value',w,'startMs',day_start+(w->>'startMinute')::bigint*60000,'endMs',day_start+(w->>'endMinute')::bigint*60000);
exception when others then return null;
end $$;

create function kits_autobid_durable_candidate.timed_claim_fixture_at(p_id uuid,p_scope uuid,p_revision bigint,p_tick bigint,p_now timestamptz) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare w jsonb;
begin
 if p_id is null then return false;end if;
 w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_revision,p_tick,p_now);if w is null then return false;end if;
 -- The window guard holds scope FOR UPDATE. Never overlap another unresolved
 -- operation or accept a clock moving backwards into an earlier new minute.
 if exists(select 1 from kits_autobid_durable_candidate.timed_claim_fixture where scope_id=p_scope and (state='claimed' or tick_ms>p_tick)) then return false;end if;
 insert into kits_autobid_durable_candidate.timed_claim_fixture values(p_id,p_scope,p_revision,p_tick,(w->>'startMs')::bigint,(w->>'endMs')::bigint,w->'value','claimed') on conflict do nothing;
 return found;
end $$;
create function kits_autobid_durable_candidate.timed_append_fixture_at(p_id uuid,p_scope uuid,p_revision bigint,p_tick bigint,p_now timestamptz) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare w jsonb; c kits_autobid_durable_candidate.timed_claim_fixture%rowtype;
begin
 w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_revision,p_tick,p_now);if w is null then return false;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_id and scope_id=p_scope and rule_revision=p_revision and tick_ms=p_tick and state='claimed' for update;
 if not found or c.window_data is distinct from w->'value' or c.window_start_ms<>(w->>'startMs')::bigint or c.window_end_ms<>(w->>'endMs')::bigint then return false;end if;
 update kits_autobid_durable_candidate.timed_claim_fixture set state='recorded' where id=p_id;return true;
end $$;
-- Test-only clock wrappers: callers cannot choose time or tick. The second DB
-- clock sample happens after row-lock wait, before insert/append. Production
-- must independently review the service-only RPC and every lock order.
create function kits_autobid_durable_candidate.timed_claim_fixture_now(p_id uuid,p_scope uuid,p_revision bigint) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare first_now timestamptz; last_now timestamptz; tick bigint; w jsonb;
begin
 first_now:=clock_timestamp();tick:=floor(extract(epoch from first_now)*1000/60000)::bigint*60000;
 w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_revision,tick,first_now);if w is null then return null;end if;
 last_now:=clock_timestamp();if last_now<first_now or not kits_autobid_durable_candidate.timed_claim_fixture_at(p_id,p_scope,p_revision,tick,last_now) then return null;end if;
 return jsonb_build_object('id',p_id,'tickMs',tick,'window',w->'value','windowStartMs',(w->>'startMs')::bigint,'windowEndMs',(w->>'endMs')::bigint);
end $$;
create function kits_autobid_durable_candidate.timed_append_fixture_now(p_id uuid,p_scope uuid,p_revision bigint,p_tick bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare first_now timestamptz;last_now timestamptz;w jsonb;
begin
 first_now:=clock_timestamp();w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_revision,p_tick,first_now);if w is null then return false;end if;
 last_now:=clock_timestamp();if last_now<first_now then return false;end if;
 return kits_autobid_durable_candidate.timed_append_fixture_at(p_id,p_scope,p_revision,p_tick,last_now);
end $$;
revoke all on all functions in schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;
