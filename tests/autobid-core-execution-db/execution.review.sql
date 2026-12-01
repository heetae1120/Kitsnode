-- ISOLATED REVIEW ONLY. This schema does not register a scheduler or a writer.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_exec_review;
REVOKE ALL ON SCHEMA kits_exec_review FROM PUBLIC,anon,authenticated,service_role;
-- Obsolete split-state candidate preserved solely for regression reproduction.
CREATE TABLE kits_exec_review.gate(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false);
INSERT INTO kits_exec_review.gate VALUES(true,false);
CREATE TABLE kits_exec_review.state(scope_id uuid PRIMARY KEY REFERENCES kits_live_consent_candidate.rule(id),running boolean NOT NULL DEFAULT false,single_writer_agreement boolean NOT NULL DEFAULT false,control_version bigint NOT NULL DEFAULT 0,confirmed_bid integer NOT NULL CHECK(confirmed_bid BETWEEN 50 AND 100000 AND confirmed_bid%10=0));
CREATE TABLE kits_exec_review.attempt(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES kits_live_consent_candidate.rule(id),slot_id uuid NOT NULL,slot_ms bigint NOT NULL,account text NOT NULL,group_id text NOT NULL,product text NOT NULL,rule_revision bigint NOT NULL,control_version bigint NOT NULL,window_value jsonb NOT NULL,window_start_ms bigint NOT NULL,window_end_ms bigint NOT NULL,before_bid integer NOT NULL,proposed_bid integer,state text NOT NULL CHECK(state IN('claimed','sending','consumed','applied','blocked','paused','unconfirmed','unchanged')),reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,UNIQUE(account,product,slot_ms));
CREATE UNIQUE INDEX one_unresolved_product ON kits_exec_review.attempt(account,product) WHERE state IN ('claimed','sending','consumed','unconfirmed','paused');
CREATE TABLE kits_exec_review.stop_op(id uuid PRIMARY KEY,scope_id uuid NOT NULL,actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE kits_exec_review.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_exec_review.state ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_exec_review.stop_op ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_exec_review.attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_exec_review FROM PUBLIC,anon,authenticated,service_role;
-- This candidate uses database time and a 10-minute slot only for testing.
-- rule/consent are the distinct live candidates, NEVER the mock consent.
CREATE FUNCTION kits_exec_review.eligible(p_scope uuid,p_revision bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; s kits_exec_review.state%rowtype; own uuid; w jsonb; local_time timestamp; day_num int; minute_num int; tick bigint; start_ms bigint; end_ms bigint;
BEGIN
 IF p_scope IS NULL OR p_revision IS NULL OR p_revision<0 THEN RETURN NULL;END IF;
 SELECT owner_id INTO own FROM kits_live_consent_candidate.rule WHERE id=p_scope; IF own IS NULL THEN RETURN NULL;END IF;
 -- The guard holds owner/advisory, user, connection, live rule and consent
 -- locks through the transaction; legacy reversed locks fail closed via NOWAIT.
 IF NOT public.kits_autobid_live_consent_guard_candidate(p_scope,p_revision) THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=own FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO s FROM kits_exec_review.state WHERE scope_id=p_scope FOR UPDATE;IF NOT FOUND OR NOT s.running OR NOT s.single_writer_agreement OR s.confirmed_bid IS NULL OR NOT coalesce((SELECT enabled FROM kits_exec_review.gate WHERE id FOR SHARE),false) THEN RETURN NULL;END IF;
 local_time:=clock_timestamp() AT TIME ZONE 'Asia/Seoul';day_num:=extract(isodow FROM local_time)::int-1;minute_num:=extract(hour FROM local_time)::int*60+extract(minute FROM local_time)::int;
 SELECT value INTO w FROM jsonb_array_elements(r.windows) WHERE (value->>'day')::int=day_num AND (value->>'startMinute')::int<=minute_num AND minute_num<(value->>'endMinute')::int;
 IF w IS NULL THEN RETURN NULL;END IF;
 start_ms:=floor(extract(epoch FROM ((date_trunc('day',local_time)+(w->>'startMinute')::int*interval '1 minute') AT TIME ZONE 'Asia/Seoul'))*1000)::bigint;
 end_ms:=floor(extract(epoch FROM ((date_trunc('day',local_time)+(w->>'endMinute')::int*interval '1 minute') AT TIME ZONE 'Asia/Seoul'))*1000)::bigint;
 tick:=floor(extract(epoch FROM clock_timestamp())/600)::bigint*600000;
 RETURN jsonb_build_object('scope',r.id,'owner',own,'revision',r.revision,'controlVersion',s.control_version,'account',r.account,'campaign',r.campaign,'group',r.ad_group,'product',r.product,'before',s.confirmed_bid,'min',r.min_bid,'max',r.max_bid,'step',r.max_change,'windows',r.windows,'window',w,'windowStartMs',start_ms,'windowEndMs',end_ms,'slotMs',tick);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kits_exec_review.eligible(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_exec_claim_review(p_scope uuid,p_slot uuid,p_revision bigint,p_attempt uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x jsonb;
BEGIN
 IF p_slot IS NULL OR p_attempt IS NULL THEN RETURN NULL;END IF;
 x:=kits_exec_review.eligible(p_scope,p_revision);IF x IS NULL OR (x->>'before')::int NOT BETWEEN (x->>'min')::int AND (x->'window'->>'maxBid')::int THEN RETURN NULL; END IF;
 INSERT INTO kits_exec_review.attempt(id,scope_id,slot_id,slot_ms,account,group_id,product,rule_revision,control_version,window_value,window_start_ms,window_end_ms,before_bid,state)
 VALUES(p_attempt,p_scope,p_slot,(x->>'slotMs')::bigint,x->>'account',x->>'group',x->>'product',p_revision,(x->>'controlVersion')::bigint,x->'window',(x->>'windowStartMs')::bigint,(x->>'windowEndMs')::bigint,(x->>'before')::int,'claimed') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- The unique-index insertion may have waited. Do not return an already
 -- expired slot or window even if the original check succeeded.
 IF kits_exec_review.eligible(p_scope,p_revision) IS DISTINCT FROM x THEN DELETE FROM kits_exec_review.attempt WHERE id=p_attempt;RETURN NULL;END IF;
 RETURN jsonb_build_object('attemptId',p_attempt,'ruleId',p_scope,'slotId',p_slot,'ruleVersion',p_revision,'customerId',x->>'account','campaignId',x->>'campaign','groupId',x->>'group','productId',x->>'product','confirmedBid',(x->>'before')::int,'minBid',(x->>'min')::int,'maxBid',(x->>'max')::int,'maxChange',(x->>'step')::int,'windowMaxBid',(x->'window'->>'maxBid')::int,'windows',x->'windows','windowStartsAtMs',(x->>'windowStartMs')::bigint,'windowEndsAtMs',(x->>'windowEndMs')::bigint,'singleWriterAgreement',true);
END $$;
-- Re-derive live consent/rule/window/time and the persisted observed bid.
CREATE FUNCTION public.kits_exec_mark_review(p_scope uuid,p_slot uuid,p_revision bigint,p_attempt uuid,p_before integer,p_after integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x jsonb;a kits_exec_review.attempt%rowtype;
BEGIN
 x:=kits_exec_review.eligible(p_scope,p_revision);IF x IS NULL THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_exec_review.attempt WHERE id=p_attempt AND scope_id=p_scope AND slot_id=p_slot AND rule_revision=p_revision AND state='claimed' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 IF kits_exec_review.eligible(p_scope,p_revision) IS DISTINCT FROM x THEN RETURN false;END IF;
 IF a.control_version<>(x->>'controlVersion')::bigint OR a.slot_ms<>(x->>'slotMs')::bigint OR a.window_value IS DISTINCT FROM x->'window' OR a.window_start_ms<>(x->>'windowStartMs')::bigint OR a.window_end_ms<>(x->>'windowEndMs')::bigint OR a.before_bid IS DISTINCT FROM p_before OR p_before<>(x->>'before')::int OR p_after IS NULL OR p_after%10<>0 OR p_after NOT BETWEEN (x->>'min')::int AND (x->'window'->>'maxBid')::int OR abs(p_after-p_before)>(x->>'step')::int OR p_after=p_before THEN RETURN false;END IF;
 UPDATE kits_exec_review.attempt SET state='sending',proposed_bid=p_after WHERE id=p_attempt;RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
-- Atomic single consume immediately before a provider call. It prevents replay
-- but it cannot make external PUT atomic with a later stop or external write.
CREATE FUNCTION public.kits_exec_consume_review(p_scope uuid,p_attempt uuid,p_account text,p_group text,p_product text,p_before integer,p_after integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rev bigint;x jsonb;a kits_exec_review.attempt%rowtype;
BEGIN
 SELECT rule_revision INTO rev FROM kits_exec_review.attempt WHERE id=p_attempt AND scope_id=p_scope;IF rev IS NULL THEN RETURN false;END IF;
 x:=kits_exec_review.eligible(p_scope,rev);IF x IS NULL THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_exec_review.attempt WHERE id=p_attempt AND scope_id=p_scope AND state='sending' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 IF kits_exec_review.eligible(p_scope,rev) IS DISTINCT FROM x THEN RETURN false;END IF;
 IF a.account IS DISTINCT FROM p_account OR a.group_id IS DISTINCT FROM p_group OR a.product IS DISTINCT FROM p_product OR a.group_id IS DISTINCT FROM x->>'group' OR a.before_bid IS DISTINCT FROM p_before OR a.proposed_bid IS DISTINCT FROM p_after OR a.control_version<>(x->>'controlVersion')::bigint OR a.slot_ms<>(x->>'slotMs')::bigint OR a.window_value IS DISTINCT FROM x->'window' OR a.window_end_ms<>(x->>'windowEndMs')::bigint THEN RETURN false;END IF;
 UPDATE kits_exec_review.attempt SET state='consumed' WHERE id=p_attempt;RETURN true;
END $$;
-- Historic split stop, retained only to prove the cross-ledger defect.
CREATE FUNCTION public.kits_exec_stop_review(p_scope uuid,p_actor uuid,p_session uuid,p_operation uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid; previous kits_exec_review.stop_op%rowtype; flight boolean;
BEGIN
 IF p_scope IS NULL OR p_actor IS NULL OR p_session IS NULL OR p_operation IS NULL THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kits_live_consent_candidate.rule WHERE id=p_scope;IF owner IS NULL OR owner<>p_actor THEN RETURN NULL;END IF;
 IF NOT kits_live_consent_candidate.auth_member(p_actor,p_session) THEN RETURN NULL;END IF;
 PERFORM 1 FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=p_actor FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM 1 FROM kits_exec_review.state WHERE scope_id=p_scope FOR UPDATE;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO previous FROM kits_exec_review.stop_op WHERE id=p_operation;
 IF FOUND AND (previous.scope_id<>p_scope OR previous.actor_id<>p_actor) THEN RETURN NULL;END IF;
 IF NOT FOUND THEN UPDATE kits_exec_review.state SET running=false,control_version=control_version+1 WHERE scope_id=p_scope;INSERT INTO kits_exec_review.stop_op VALUES(p_operation,p_scope,p_actor,clock_timestamp());END IF;
 SELECT EXISTS(SELECT FROM kits_exec_review.attempt WHERE scope_id=p_scope AND state IN('sending','consumed','unconfirmed')) INTO flight;
 RETURN jsonb_build_object('stopped',true,'inFlight',flight);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
-- Unconfirmed and external-change pauses remain durable fences against ANY
-- later slot. An explicit audited reconciliation/restart is not implemented.
CREATE FUNCTION public.kits_exec_finish_review(p_scope uuid,p_slot uuid,p_revision bigint,p_attempt uuid,p_status text,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid;a kits_exec_review.attempt%rowtype;s kits_exec_review.state%rowtype;
BEGIN
 IF p_status IS NULL OR p_status NOT IN('applied','blocked','paused','unconfirmed','unchanged') OR p_reason IS NULL OR NOT (
  (p_status='applied' AND p_reason='verified_observation') OR
  (p_status='unchanged' AND p_reason='within_target') OR
  (p_status='paused' AND p_reason='external_change_detected') OR
  (p_status='unconfirmed' AND p_reason IN('authority_changed_after_intent','write_unconfirmed','verification_mismatch','verification_unavailable')) OR
  (p_status='blocked' AND p_reason IN('claim_invalid','current_outside_bounds','authority_unverified','state_unverified','proposal_invalid','estimate_basis_unverified','control_changed','read_or_plan_unavailable'))
 ) THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kits_live_consent_candidate.rule WHERE id=p_scope;IF owner IS NULL THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 PERFORM 1 FROM kits_live_consent_candidate.rule WHERE id=p_scope FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO s FROM kits_exec_review.state WHERE scope_id=p_scope FOR UPDATE;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO a FROM kits_exec_review.attempt WHERE id=p_attempt AND scope_id=p_scope AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;IF NOT FOUND OR a.state NOT IN('claimed','sending','consumed') THEN RETURN NULL;END IF;
 IF (p_status='applied' AND a.state<>'consumed') OR (p_status IN('blocked','paused','unchanged') AND a.state<>'claimed') OR (p_status='unconfirmed' AND a.state NOT IN('sending','consumed')) THEN RETURN NULL;END IF;
 UPDATE kits_exec_review.attempt SET state=p_status,reason=p_reason,finished_at=clock_timestamp() WHERE id=p_attempt;
 IF p_status='applied' THEN UPDATE kits_exec_review.state SET confirmed_bid=a.proposed_bid WHERE scope_id=p_scope;END IF;
 IF p_status IN('paused','unconfirmed') AND s.running THEN UPDATE kits_exec_review.state SET running=false,control_version=control_version+1 WHERE scope_id=p_scope;END IF;
 RETURN jsonb_build_object('recorded',true,'controlState',CASE WHEN (SELECT running FROM kits_exec_review.state WHERE scope_id=p_scope) THEN 'running' ELSE 'stopped' END);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_exec_claim_review(uuid,uuid,bigint,uuid),public.kits_exec_mark_review(uuid,uuid,bigint,uuid,integer,integer),public.kits_exec_consume_review(uuid,uuid,text,text,text,integer,integer),public.kits_exec_stop_review(uuid,uuid,uuid,uuid),public.kits_exec_finish_review(uuid,uuid,bigint,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
-- Isolated DB owner only; no production grants.
