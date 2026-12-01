-- TEST ONLY: require a saved KST window at BOTH claim and append.
-- Current UTC hour remains the unique slot; multiple windows within one hour
-- still yield at most one run. This intentionally does not catch up old hours.
create or replace function kits_autobid_durable_candidate.guard(p_scope uuid,p_revision bigint,p_slot bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare s kits_autobid_durable_candidate.scope%rowtype; a kitsnode_ads_private.connections%rowtype; now_ms bigint; owner uuid; local_now timestamp; weekday int; minute_of_day int;
begin
 if p_scope is null or p_revision is null or p_slot is null or p_slot<0 or p_slot%3600000<>0 then return false;end if;
 select owner_id into owner from kits_autobid_durable_candidate.scope where id=p_scope;if owner is null then return false;end if;
 perform 1 from auth.users where id=owner and aud='authenticated' and not coalesce(is_anonymous,false) and deleted_at is null and (banned_until is null or banned_until<=clock_timestamp()) for update;if not found then return false;end if;
 select * into a from kitsnode_ads_private.connections where id=(select connection_id from kits_autobid_durable_candidate.scope where id=p_scope) and user_id=owner for update;
 if not found or a.status<>'read_connected' then return false;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope and owner_id=owner for update;
 now_ms:=floor(extract(epoch from clock_timestamp())*1000);local_now:=clock_timestamp() at time zone 'Asia/Seoul';weekday:=extract(isodow from local_now)::int-1;minute_of_day:=extract(hour from local_now)::int*60+extract(minute from local_now)::int;
 if not found or s.connection_id<>a.id or s.customer_id is distinct from a.customer_id or s.connection_revision is distinct from a.revision or not(s.running and s.consent and s.rule_configured) or s.execution<>'mock' or s.rule_revision<>p_revision or s.policy_version<>'mock-only-v1' or s.policy_hash<>'0000000000000000000000000000000000000000000000000000000000000000' or now_ms<p_slot or now_ms>=p_slot+3600000 or s.mock_strategy->>'timezone' is distinct from 'Asia/Seoul' or jsonb_typeof(s.mock_strategy->'windows') is distinct from 'array' then return false;end if;
 if not exists(select 1 from jsonb_array_elements(s.mock_strategy->'windows') w where (w->>'day')::int=weekday and (w->>'startMinute')::int<=minute_of_day and minute_of_day<(w->>'endMinute')::int) then return false;end if;
 return true;
exception when others then return false;
end $$;

-- Test-only scope lease; lock/recheck claim and binding in the same DB
-- transaction. A production service role wrapper must be separately reviewed.
create function kits_autobid_durable_candidate.load_claimed_scope(p_claim uuid,p_scope uuid,p_revision bigint,p_slot bigint) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare s kits_autobid_durable_candidate.scope%rowtype;
begin
 if not kits_autobid_durable_candidate.guard(p_scope,p_revision,p_slot) then return null;end if;
 perform 1 from kits_autobid_durable_candidate.claim where id=p_claim and scope_id=p_scope and rule_revision=p_revision and slot_ms=p_slot and state='claimed' for update;
 if not found then return null;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope;
 return jsonb_build_object('execution','mock','claimId',p_claim,'ruleId',s.id,'connectionId',s.connection_id,'ownerId',s.owner_id,'customerId',s.customer_id,'connectionRevision',s.connection_revision,'ruleVersion',s.rule_revision,'slotStartMs',p_slot,'campaignId',s.campaign_id,'groupId',s.group_id,'targetId',s.product_id,'pcPosition',(s.mock_strategy->>'pcRank')::int,'mobilePosition',(s.mock_strategy->>'mobileRank')::int);
exception when others then return null;
end $$;
revoke all on function kits_autobid_durable_candidate.load_claimed_scope(uuid,uuid,bigint,bigint) from public,anon,authenticated,service_role;
