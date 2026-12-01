-- TEST ONLY overlay. Not a production migration or deployment.
-- A tightly typed, non-identifying decision record; identifiers are prohibited.
create function kits_autobid_durable_candidate.valid_shadow_result(v jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog as $$
declare k text; n numeric; item jsonb;
begin
 if jsonb_typeof(v) is distinct from 'object' or v-ARRAY['status','execution','currentBid','proposedBid','referenceBid','pcPosition','mobilePosition','rankGuaranteed','simultaneousRank','blockers'] <> '{}'::jsonb
    or v->>'status' is distinct from 'shadow_only' or v->>'execution' is distinct from 'disabled'
    or v->'rankGuaranteed' is distinct from 'false'::jsonb or jsonb_typeof(v->'blockers') is distinct from 'array' then return false;end if;
 if jsonb_array_length(v->'blockers')>16 then return false;end if;
 for item in select value from jsonb_array_elements(v->'blockers') loop
  if jsonb_typeof(item)<>'string' or item#>>'{}' not in ('invalid_rule','clock_unavailable','rank_estimate_unavailable','rank_target_above_cap','current_outside_bounds','source_unavailable','atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified','snapshot_invalid','snapshot_stale','desired_bid_invalid','target_changed_during_read','adgroup_inactive','adgroup_lock_unverified','target_inactive','product_lock_unverified','individual_bid_conversion_required','current_bid_unavailable') then return false;end if;
 end loop;
 foreach k in array ARRAY['currentBid','proposedBid','referenceBid'] loop
  if v ? k and v->k<>'null'::jsonb then
   if jsonb_typeof(v->k)<>'number' or v->>k !~ '^[0-9]{1,6}$' then return false;end if;
   n:=(v->>k)::numeric;if n<50 or n>100000 or mod(n,10)<>0 then return false;end if;
  end if;
 end loop;
 foreach k in array ARRAY['pcPosition','mobilePosition'] loop
  if v ? k and (jsonb_typeof(v->k)<>'number' or v->>k !~ '^[1-4]$') then return false;end if;
 end loop;
 if v ? 'simultaneousRank' and v->>'simultaneousRank' is distinct from 'unverified' then return false;end if;
 if (v ? 'pcPosition')<>(v ? 'mobilePosition') or (v ? 'pcPosition')<>(v ? 'simultaneousRank') then return false;end if;
 return true;
exception when others then return false;
end $$;
revoke all on function kits_autobid_durable_candidate.valid_shadow_result(jsonb) from public,anon,authenticated,service_role;
alter table kits_autobid_durable_candidate.result drop constraint result_result_check;
alter table kits_autobid_durable_candidate.result add constraint shadow_result_whitelist check(kits_autobid_durable_candidate.valid_shadow_result(result));

create or replace function kits_autobid_durable_candidate.append_result(p_id uuid,p_scope uuid,p_revision bigint,p_slot bigint,p_result jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare s kits_autobid_durable_candidate.scope%rowtype; current_bid int; proposed int;
begin
 if not kits_autobid_durable_candidate.valid_shadow_result(p_result) or not kits_autobid_durable_candidate.guard(p_scope,p_revision,p_slot) then return false;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope;
 if p_result->'proposedBid' is not null and p_result->'proposedBid'<>'null'::jsonb then
  if not(p_result ? 'currentBid') or p_result->'currentBid'='null'::jsonb then return false;end if;
  current_bid:=(p_result->>'currentBid')::int;proposed:=(p_result->>'proposedBid')::int;
  if current_bid<s.min_bid or current_bid>s.max_bid or proposed<s.min_bid or proposed>s.max_bid or abs(proposed-current_bid)>s.max_change then return false;end if;
 end if;
 perform 1 from kits_autobid_durable_candidate.claim where id=p_id and scope_id=p_scope and rule_revision=p_revision and slot_ms=p_slot and state='claimed' for update;
 if not found then return false;end if;
 insert into kits_autobid_durable_candidate.result values(p_id,p_result);
 update kits_autobid_durable_candidate.claim set state='recorded' where id=p_id;return true;
end $$;
