-- REVIEW CANDIDATE ONLY; apply only to disposable DB after 22. No deployment,
-- no credentials or provider writes. This establishes the reserve -> durable
-- sending intent -> consume once contract for the isolated executor tests.
-- reference_bid is only a durable comparison value, not evidence of a current
-- provider bid. Integration MUST read and compare a fresh independently
-- authorized provider snapshot before preparing and again before sending;
-- rank data must also come from a separately bound provider observation. This
-- file cannot attest or authorize those observations, and has no real source.
BEGIN;
-- Same fields as the persisted operator timetable. Empty means no execution;
-- no mock consent is copied. Rule edits require revision+new live authority.
ALTER TABLE kits_autobid_live_candidate.rule ADD COLUMN weekly_windows jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE FUNCTION kits_autobid_live_candidate.weekly_at(p_windows jsonb,p_min int,p_max int,p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE local_now timestamp; dow int; minute_day int; w jsonb; day_start timestamptz;
BEGIN
 IF jsonb_typeof(p_windows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_windows) NOT BETWEEN 1 AND 168 OR p_now IS NULL THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) t(x) WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(x ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(x) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) t(x) WHERE (x->>'day')::int NOT BETWEEN 0 AND 6 OR (x->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (x->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (x->>'startMinute')::int >= (x->>'endMinute')::int OR (x->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (x->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (x->>'maxBid')::int NOT BETWEEN p_min AND p_max OR (x->>'maxBid')::int%10<>0) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) WITH ORDINALITY x(a,i) CROSS JOIN jsonb_array_elements(p_windows) WITH ORDINALITY y(b,j) WHERE x.i<y.j AND x.a->>'day'=y.b->>'day' AND (x.a->>'startMinute')::int<(y.b->>'endMinute')::int AND (y.b->>'startMinute')::int<(x.a->>'endMinute')::int) THEN RETURN NULL;END IF;
 local_now:=p_now AT TIME ZONE 'Asia/Seoul';dow:=extract(isodow from local_now)::int-1;minute_day:=extract(hour from local_now)::int*60+extract(minute from local_now)::int;
 SELECT x INTO w FROM jsonb_array_elements(p_windows) t(x) WHERE (x->>'day')::int=dow AND (x->>'startMinute')::int<=minute_day AND minute_day<(x->>'endMinute')::int;
 IF w IS NULL THEN RETURN NULL;END IF;day_start:=date_trunc('day',local_now) AT TIME ZONE 'Asia/Seoul';
 RETURN jsonb_build_object('value',w,'startAt',day_start+(w->>'startMinute')::int*interval '1 minute','endAt',day_start+(w->>'endMinute')::int*interval '1 minute');
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
-- Verified provider state is not an operator rule edit and does not invalidate
-- consent. No service-role setter is granted here: a future reviewed evidence
-- capture function must prove target, timestamp and provider provenance.
CREATE TABLE kits_autobid_live_candidate.observed_bid(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_candidate.rule(id),connection_id uuid NOT NULL,connection_revision bigint NOT NULL,customer_id text NOT NULL,product_id text NOT NULL,rule_revision bigint NOT NULL,control_generation bigint NOT NULL,rule_generation bigint NOT NULL,campaign_id text NOT NULL,group_id text NOT NULL,bid int NOT NULL CHECK(bid BETWEEN 50 AND 100000 AND bid%10=0),observed_at timestamptz NOT NULL);
ALTER TABLE kits_autobid_live_candidate.observed_bid ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_live_candidate.observed_bid FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE kits_autobid_live_candidate.live_authorization ADD COLUMN single_writer_agreement boolean NOT NULL DEFAULT false;
ALTER TABLE kits_autobid_live_candidate.attempt ALTER COLUMN after_bid DROP NOT NULL;
ALTER TABLE kits_autobid_live_candidate.attempt DROP CONSTRAINT attempt_state_check;
ALTER TABLE kits_autobid_live_candidate.attempt ADD CONSTRAINT attempt_state_check CHECK(state IN ('claimed','sending','unconfirmed','applied','blocked','paused','unchanged'));
CREATE FUNCTION kits_autobid_live_candidate.reserve(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype; observed kits_autobid_live_candidate.observed_bid%rowtype;w jsonb;
BEGIN
 IF p_id IS NULL OR p_slot IS NULL OR NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 w:=kits_autobid_live_candidate.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO observed FROM kits_autobid_live_candidate.observed_bid WHERE rule_id=p_rule FOR UPDATE;
 IF NOT FOUND OR observed.connection_id IS DISTINCT FROM r.connection_id OR observed.connection_revision IS DISTINCT FROM r.connection_revision OR observed.customer_id IS DISTINCT FROM r.customer_id OR observed.product_id IS DISTINCT FROM r.product_id OR observed.rule_revision IS DISTINCT FROM r.revision OR observed.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_candidate.control WHERE id) OR observed.rule_generation IS DISTINCT FROM r.generation OR observed.campaign_id IS DISTINCT FROM r.campaign_id OR observed.group_id IS DISTINCT FROM r.group_id OR observed.bid>(w->'value'->>'maxBid')::int OR observed.observed_at>clock_timestamp() OR observed.observed_at<clock_timestamp()-interval '30 seconds' OR NOT EXISTS(SELECT 1 FROM kits_autobid_live_candidate.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN NULL;END IF;
 INSERT INTO kits_autobid_live_candidate.attempt(id,rule_id,slot_id,rule_revision,control_generation,rule_generation,tick_start,before_bid,after_bid,customer_id,campaign_id,group_id,product_id,max_change,window_start,window_end,max_bid,state) VALUES(p_id,p_rule,p_slot,p_revision,(SELECT generation FROM kits_autobid_live_candidate.control WHERE id),r.generation,date_trunc('minute',clock_timestamp()),observed.bid,NULL,r.customer_id,r.campaign_id,r.group_id,r.product_id,r.max_change,(w->>'startAt')::timestamptz,(w->>'endAt')::timestamptz,(w->'value'->>'maxBid')::int,'claimed') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('attemptId',p_id,'ruleId',p_rule,'slotId',p_slot,'ruleVersion',p_revision,'customerId',r.customer_id,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'confirmedBid',observed.bid,'minBid',50,'maxBid',r.max_bid,'maxChange',r.max_change,'singleWriterAgreement',true,'windows',r.weekly_windows);
END $$;
CREATE FUNCTION kits_autobid_live_candidate.mark_sending(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype;a kits_autobid_live_candidate.attempt%rowtype;w jsonb;
BEGIN
 IF NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 w:=kits_autobid_live_candidate.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_live_candidate.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_candidate.observed_bid WHERE rule_id=p_rule AND connection_id=r.connection_id AND connection_revision=r.connection_revision AND customer_id=r.customer_id AND product_id=r.product_id AND rule_revision=r.revision AND control_generation=(SELECT generation FROM kits_autobid_live_candidate.control WHERE id) AND rule_generation=r.generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND bid=p_before AND observed_at<=clock_timestamp() AND observed_at>=clock_timestamp()-interval '30 seconds' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_candidate.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR p_after IS NULL OR p_after NOT BETWEEN 50 AND (w->'value'->>'maxBid')::int OR p_after%10<>0 OR p_after=p_before OR abs(p_after-p_before)>r.max_change OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM (w->>'startAt')::timestamptz OR a.window_end IS DISTINCT FROM (w->>'endAt')::timestamptz OR a.max_bid IS DISTINCT FROM (w->'value'->>'maxBid')::int THEN RETURN false;END IF;
 UPDATE kits_autobid_live_candidate.attempt SET state='sending',after_bid=p_after WHERE id=p_id AND state='claimed';RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION kits_autobid_live_candidate.consume(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype;a kits_autobid_live_candidate.attempt%rowtype;w jsonb;
BEGIN
 IF NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 w:=kits_autobid_live_candidate.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_live_candidate.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_candidate.observed_bid WHERE rule_id=p_rule AND connection_id=r.connection_id AND connection_revision=r.connection_revision AND customer_id=r.customer_id AND product_id=r.product_id AND rule_revision=r.revision AND control_generation=(SELECT generation FROM kits_autobid_live_candidate.control WHERE id) AND rule_generation=r.generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND bid=p_before AND observed_at<=clock_timestamp() AND observed_at>=clock_timestamp()-interval '30 seconds' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_candidate.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR a.after_bid IS DISTINCT FROM p_after OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM (w->>'startAt')::timestamptz OR a.window_end IS DISTINCT FROM (w->>'endAt')::timestamptz OR a.max_bid IS DISTINCT FROM (w->'value'->>'maxBid')::int OR a.after_bid>(w->'value'->>'maxBid')::int OR clock_timestamp()>=(w->>'endAt')::timestamptz THEN RETURN false;END IF;
 UPDATE kits_autobid_live_candidate.attempt SET consumed_at=clock_timestamp() WHERE id=p_id AND state='sending' AND consumed_at IS NULL;RETURN FOUND;
END $$;
CREATE FUNCTION kits_autobid_live_candidate.load_sending(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a kits_autobid_live_candidate.attempt%rowtype;
BEGIN
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id;IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL OR NOT kits_autobid_live_candidate.guard(a.rule_id,a.rule_revision) THEN RETURN NULL;END IF;
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id FOR UPDATE;IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('state',a.state,'executionAuthorized',true,'attemptId',a.id,'ruleId',a.rule_id,'slotId',a.slot_id,'ruleVersion',a.rule_revision,'customerId',a.customer_id,'campaignId',a.campaign_id,'groupId',a.group_id,'productId',a.product_id,'expectedBid',a.before_bid,'newBid',a.after_bid,'windowStartsAtMs',(extract(epoch from a.window_start)*1000)::bigint,'windowEndsAtMs',(extract(epoch from a.window_end)*1000)::bigint,'windowMaxBid',a.max_bid);
END $$;
CREATE OR REPLACE FUNCTION kits_autobid_live_candidate.finish(p_id uuid,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a kits_autobid_live_candidate.attempt%rowtype;
BEGIN
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 -- Before sending, an ordinary blocked/unchanged outcome is safe to close.
 -- After durable sending intent, only unconfirmed can close this transition;
 -- even a provider success cannot release the hold without a later reviewed
 -- evidence-verification function. Returning false preserves the hold.
 IF a.state='claimed' AND p_state IN ('blocked','paused','unchanged') THEN
  UPDATE kits_autobid_live_candidate.attempt SET state=p_state WHERE id=p_id;RETURN true;
 END IF;
 IF a.state='sending' AND p_state='unconfirmed' THEN UPDATE kits_autobid_live_candidate.attempt SET state='unconfirmed' WHERE id=p_id;RETURN true;END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_candidate.weekly_at(jsonb,int,int,timestamptz),kits_autobid_live_candidate.reserve(uuid,uuid,uuid,bigint),kits_autobid_live_candidate.mark_sending(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_candidate.load_sending(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_candidate.reserve(uuid,uuid,uuid,bigint),kits_autobid_live_candidate.mark_sending(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_candidate.load_sending(uuid) TO service_role;
COMMIT;
