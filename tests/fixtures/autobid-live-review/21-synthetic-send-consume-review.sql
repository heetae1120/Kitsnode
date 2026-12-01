-- ISOLATED REVIEW ONLY. This is NOT an operational migration: it depends on
-- mock-only scope, synthetic consent and fixture claims. Never apply to the
-- hosted database or use its synthetic consent to authorize real writes.
create table kits_autobid_durable_candidate.synthetic_send_gate(id boolean primary key default true check(id),enabled boolean not null default false);
insert into kits_autobid_durable_candidate.synthetic_send_gate(id,enabled) values(true,false);
create table kits_autobid_durable_candidate.synthetic_send_assignment(scope_id uuid primary key references kits_autobid_durable_candidate.scope(id),operator_id uuid not null,enabled boolean not null default false);
alter table kits_autobid_durable_candidate.window_intent_fixture add column synthetic_send_consumed_at timestamptz;
revoke all on kits_autobid_durable_candidate.synthetic_send_gate,kits_autobid_durable_candidate.synthetic_send_assignment from public,anon,authenticated,service_role;
alter table kits_autobid_durable_candidate.synthetic_send_gate enable row level security;
alter table kits_autobid_durable_candidate.synthetic_send_assignment enable row level security;

-- Same identifier and values as the previously persisted intent. The caller
-- cannot provide a clock, toggle a control, release the token, or reissue it.
-- Transactional row locks serialize duplicate calls and block a concurrent
-- stop implemented using the same global -> owner/connection/scope -> consent
-- -> assignment -> intent lock order. Once committed, provider I/O is outside
-- this transaction and can still race with a subsequent stop.
create function public.autobid_synthetic_consume_send(p_attempt uuid,p_scope uuid,p_slot uuid,p_revision bigint,p_customer text,p_campaign text,p_group text,p_product text,p_before int,p_after int,p_start bigint,p_end bigint,p_max int) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare c kits_autobid_durable_candidate.timed_claim_fixture%rowtype; s kits_autobid_durable_candidate.scope%rowtype; i kits_autobid_durable_candidate.window_intent_fixture%rowtype; w jsonb; t timestamptz;
begin
 perform 1 from kits_autobid_durable_candidate.synthetic_send_gate where id and enabled for update;if not found then return false;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_slot and scope_id=p_scope and rule_revision=p_revision and state='claimed';if not found then return false;end if;
 if not kits_autobid_durable_candidate.synthetic_live_guard(p_scope,p_revision,c.tick_ms) then return false;end if;
 perform 1 from kits_autobid_durable_candidate.synthetic_send_assignment where scope_id=p_scope and enabled for update;if not found then return false;end if;
 select * into c from kits_autobid_durable_candidate.timed_claim_fixture where id=p_slot and scope_id=p_scope and rule_revision=p_revision and state='claimed' for update;if not found then return false;end if;
 select * into s from kits_autobid_durable_candidate.scope where id=p_scope;
 select * into i from kits_autobid_durable_candidate.window_intent_fixture where id=p_attempt and scope_id=p_scope and claim_id=p_slot and rule_revision=p_revision and state='sending' for update;
 if not found or i.synthetic_send_consumed_at is not null or i.before_bid is distinct from p_before or i.proposed_bid is distinct from p_after or s.customer_id is distinct from p_customer or s.campaign_id is distinct from p_campaign or s.group_id is distinct from p_group or s.product_id is distinct from p_product or c.window_start_ms is distinct from p_start or c.window_end_ms is distinct from p_end or (c.window_data->>'maxBid')::int is distinct from p_max or p_after>p_max then return false;end if;
 t:=clock_timestamp();w:=kits_autobid_durable_candidate.timed_window_fixture_at(p_scope,p_revision,c.tick_ms,t);
 if w is null or w->'value' is distinct from c.window_data or (w->>'startMs')::bigint is distinct from p_start or (w->>'endMs')::bigint is distinct from p_end then return false;end if;
 update kits_autobid_durable_candidate.window_intent_fixture set synthetic_send_consumed_at=t where id=p_attempt and synthetic_send_consumed_at is null;
 return found;
exception when others then return false;
end $$;
revoke all on function public.autobid_synthetic_consume_send(uuid,uuid,uuid,bigint,text,text,text,text,int,int,bigint,bigint,int) from public,anon,authenticated,service_role;
grant execute on function public.autobid_synthetic_consume_send(uuid,uuid,uuid,bigint,text,text,text,text,int,int,bigint,bigint,int) to service_role;
