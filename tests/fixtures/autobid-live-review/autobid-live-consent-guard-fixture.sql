-- ISOLATED TEST ONLY. This synthetic acknowledgement is NOT real consent and
-- cannot authorize provider writes. No public or service-role grants exist.
create table kits_autobid_durable_candidate.synthetic_live_consent (
 scope_id uuid primary key references kits_autobid_durable_candidate.scope(id),
 owner_id uuid not null, policy text not null check(policy='synthetic-live-policy-not-for-production'),
 active boolean not null, accepted_at timestamptz not null, revoked_at timestamptz
);
alter table kits_autobid_durable_candidate.synthetic_live_consent enable row level security;
revoke all on kits_autobid_durable_candidate.synthetic_live_consent from public,anon,authenticated,service_role;

-- The caller first acquires the existing auth user -> connection -> scope
-- locks via timed_window_fixture_at, then locks this row. Revocation must use
-- that same order. This only demonstrates isolation; it is not production DDL.
create function kits_autobid_durable_candidate.synthetic_live_guard(p_scope uuid,p_rev bigint,p_tick bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare w jsonb; owner uuid;
begin
 w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_rev,p_tick,clock_timestamp());
 if w is null then return false;end if;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;
 perform 1 from kits_autobid_durable_candidate.synthetic_live_consent where scope_id=p_scope and owner_id=owner and active and revoked_at is null and policy='synthetic-live-policy-not-for-production' for update;
 return found;
end $$;
create function kits_autobid_durable_candidate.synthetic_live_mark_sending(p_id uuid,p_scope uuid,p_claim uuid,p_rev bigint,p_tick bigint,p_before int,p_after int,p_window jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not kits_autobid_durable_candidate.synthetic_live_guard(p_scope,p_rev,p_tick) then return false;end if;
 return kits_autobid_durable_candidate.window_mark_sending(p_id,p_scope,p_claim,p_rev,p_before,p_after,p_window);
end $$;
revoke all on function kits_autobid_durable_candidate.synthetic_live_guard(uuid,bigint,bigint),kits_autobid_durable_candidate.synthetic_live_mark_sending(uuid,uuid,uuid,bigint,bigint,int,int,jsonb) from public,anon,authenticated,service_role;
