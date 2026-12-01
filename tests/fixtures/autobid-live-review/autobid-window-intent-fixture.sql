-- TEST ONLY. Fake intent ledger demonstrates the guard contract; no live provider,
-- live consent, production access grants or operator authorization is present.
create table kits_autobid_durable_candidate.window_intent_fixture(
 id uuid primary key, claim_id uuid not null unique references kits_autobid_durable_candidate.timed_claim_fixture(id),
 scope_id uuid not null references kits_autobid_durable_candidate.scope(id), rule_revision bigint not null,
 before_bid int not null, proposed_bid int, state text not null check(state in ('claimed','sending','applied','blocked','paused','unchanged','unconfirmed'))
);
alter table kits_autobid_durable_candidate.window_intent_fixture enable row level security;
revoke all on kits_autobid_durable_candidate.window_intent_fixture from public,anon,authenticated,service_role;

create function kits_autobid_durable_candidate.window_intent_claim(p_id uuid,p_claim uuid,p_scope uuid,p_rev bigint,p_before int) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare c kits_autobid_durable_candidate.timed_claim_fixture%rowtype;s kits_autobid_durable_candidate.scope%rowtype;w jsonb;t timestamptz;
begin
 if p_id is null or p_scope is null or p_claim is null or p_rev is null or p_before is null then return null;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_claim and scope_id=p_scope and rule_revision=p_rev;if not found then return null;end if;
 t:=clock_timestamp();w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_rev,c.tick_ms,t);if w is null then return null;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_claim and state='claimed' for update;if not found or w->'value' is distinct from c.window_data then return null;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope;
 if p_before not between s.min_bid and (w->'value'->>'maxBid')::int or p_before%10<>0 then return null;end if;
 if exists(select 1 from kits_autobid_durable_candidate.window_intent_fixture where scope_id=p_scope and state in ('claimed','sending','unconfirmed')) then return null;end if;
 insert into kits_autobid_durable_candidate.window_intent_fixture values(p_id,p_claim,p_scope,p_rev,p_before,null,'claimed') on conflict do nothing;if not found then return null;end if;
 return jsonb_build_object('attemptId',p_id,'slotId',p_claim,'ruleId',p_scope,'ruleVersion',p_rev,'customerId',s.customer_id,'campaignId',s.campaign_id,'groupId',s.group_id,'productId',s.product_id,'confirmedBid',p_before,'minBid',s.min_bid,'maxBid',s.max_bid,'maxChange',s.max_change,'singleWriterAgreement',true,'windows',s.timed_strategy->'windows');
end $$;

create function kits_autobid_durable_candidate.window_mark_sending(p_id uuid,p_scope uuid,p_claim uuid,p_rev bigint,p_before int,p_after int,p_window jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare c kits_autobid_durable_candidate.timed_claim_fixture%rowtype;s kits_autobid_durable_candidate.scope%rowtype;i kits_autobid_durable_candidate.window_intent_fixture%rowtype;w jsonb;t timestamptz;
begin
 if p_id is null or p_scope is null or p_claim is null or p_rev is null or p_before is null or p_after is null or p_window is null then return false;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_claim and scope_id=p_scope and rule_revision=p_rev;if not found then return false;end if;
 t:=clock_timestamp();w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_rev,c.tick_ms,t);if w is null then return false;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_claim and state='claimed' for update;if not found then return false;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope;
 select * into i from kits_autobid_durable_candidate.window_intent_fixture where id=p_id and scope_id=p_scope and claim_id=p_claim and rule_revision=p_rev and state='claimed' for update;
 if not found or i.before_bid<>p_before or w->'value' is distinct from c.window_data or p_window->>'startsAtMs' is distinct from w->>'startMs' or p_window->>'endsAtMs' is distinct from w->>'endMs' or (p_window-'startsAtMs'-'endsAtMs') is distinct from w->'value' or p_after not between s.min_bid and (w->'value'->>'maxBid')::int or p_after%10<>0 or abs(p_after-p_before)>s.max_change then return false;end if;
 -- Last time sample AFTER all row locks. No claim is sent on a closed minute
 -- or changed time window. It cannot prevent a race after transaction commit.
 w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_rev,c.tick_ms,clock_timestamp());
 if w is null or w->'value' is distinct from c.window_data then return false;end if;
 update kits_autobid_durable_candidate.window_intent_fixture set state='sending',proposed_bid=p_after where id=p_id;return true;
end $$;

create function kits_autobid_durable_candidate.window_intent_finish(p_id uuid,p_scope uuid,p_status text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare i kits_autobid_durable_candidate.window_intent_fixture%rowtype;
begin
 if p_status not in ('applied','unchanged','blocked','paused','unconfirmed') then return false;end if;
 perform 1 from kits_autobid_durable_candidate.scope where id=p_scope for update;if not found then return false;end if;
 select * into i from kits_autobid_durable_candidate.window_intent_fixture where id=p_id and scope_id=p_scope for update;if not found then return false;end if;
 -- Terminal outcomes cannot be rewritten. In particular an uncertain write
 -- must never be relabelled blocked/unchanged and accidentally release a slot.
 if i.state in ('applied','blocked','paused','unchanged','unconfirmed') then return i.state=p_status;end if;
 if i.state='claimed' and p_status not in ('blocked','paused','unchanged','unconfirmed') then return false;end if;
 if i.state='sending' and p_status not in ('applied','paused','unconfirmed') then return false;end if;
 update kits_autobid_durable_candidate.window_intent_fixture set state=p_status where id=p_id;
 if p_status in ('unconfirmed','paused') then update kits_autobid_durable_candidate.scope set running=false,rule_revision=rule_revision+1 where id=p_scope;end if;
 if p_status not in ('unconfirmed','paused') then update kits_autobid_durable_candidate.timed_claim_fixture set state='recorded' where id=i.claim_id;end if;
 return true;
end $$;
revoke all on all functions in schema kits_autobid_durable_candidate from public,anon,authenticated,service_role;
