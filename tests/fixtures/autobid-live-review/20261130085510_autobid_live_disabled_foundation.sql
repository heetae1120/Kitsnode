-- REVIEW DRAFT ONLY: NOT FOR APPLICATION; NO LIVE EXECUTION GRANTS.
-- Derived from isolated 22-26 candidates; no ownership claims, memberships,
-- advertiser consent, target scopes or schedules are provisioned.
-- Existing mock schema and data are not modified.
BEGIN;
DO $preflight$ BEGIN
 IF to_regclass('kitsnode_ads_private.connections') IS NULL OR to_regclass('kitsnode_member_private.deletion_access_blocks') IS NULL OR to_regclass('kitsnode_member_private.protected_admin_registry_state') IS NULL OR to_regclass('kitsnode_member_private.protected_admin_subjects') IS NULL OR to_regclass('auth.users') IS NULL OR to_regnamespace('kits_autobid_live_private') IS NOT NULL THEN
  RAISE EXCEPTION 'live_foundation_preflight_failed';
 END IF;
END $preflight$;
-- Source: 22-live-ledger-review.sql
-- REVIEW CANDIDATE ONLY: independent of the mock ledger; DO NOT DEPLOY.
-- No provider I/O, schedules, accounts, permissions or actual consent are
-- provisioned. All gates/rules default off. Future deployment requires
-- separate review of consent capture, operator operations and race semantics.
CREATE SCHEMA kits_autobid_live_private;
REVOKE ALL ON SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kits_autobid_live_private.control(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0));
INSERT INTO kits_autobid_live_private.control(id) VALUES(true);
CREATE TABLE kits_autobid_live_private.rule(
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES auth.users(id), connection_id uuid NOT NULL,
 customer_id text NOT NULL CHECK(customer_id ~ '^[1-9][0-9]{0,15}$'), connection_revision bigint NOT NULL CHECK(connection_revision>=0),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0), enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0),
 window_start timestamptz,window_end timestamptz CHECK(window_start IS NULL OR window_end IS NULL OR window_end>window_start),max_bid int NOT NULL CHECK(max_bid BETWEEN 50 AND 100000 AND max_bid%10=0),max_change int NOT NULL CHECK(max_change BETWEEN 10 AND 100000 AND max_change%10=0),
 UNIQUE(connection_id,product_id),UNIQUE(customer_id,product_id)
);
CREATE TABLE kits_autobid_live_private.assignment(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_private.rule(id),operator_id uuid NOT NULL REFERENCES auth.users(id),enabled boolean NOT NULL DEFAULT false);
-- An empty table cannot authorize anything. Provision only via a separately
-- reviewed real-authorization capture path, never from a mock acknowledgement.
CREATE TABLE kits_autobid_live_private.live_authorization(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_private.rule(id),owner_id uuid NOT NULL REFERENCES auth.users(id),rule_revision bigint NOT NULL,connection_id uuid NOT NULL,product_id text NOT NULL,policy_version text NOT NULL CHECK(policy_version='live-bid-v1'),evidence_id uuid NOT NULL,active boolean NOT NULL DEFAULT false,accepted_at timestamptz NOT NULL,revoked_at timestamptz);
CREATE TABLE kits_autobid_live_private.attempt(
 id uuid PRIMARY KEY,rule_id uuid NOT NULL REFERENCES kits_autobid_live_private.rule(id),slot_id uuid NOT NULL,rule_revision bigint NOT NULL,control_generation bigint NOT NULL,rule_generation bigint NOT NULL,tick_start timestamptz NOT NULL,
 before_bid int NOT NULL CHECK(before_bid BETWEEN 50 AND 100000 AND before_bid%10=0),after_bid int NOT NULL CHECK(after_bid BETWEEN 50 AND 100000 AND after_bid%10=0),
 customer_id text NOT NULL,campaign_id text NOT NULL,group_id text NOT NULL,product_id text NOT NULL,max_change int NOT NULL,
 window_start timestamptz NOT NULL,window_end timestamptz NOT NULL,max_bid int NOT NULL,
 state text NOT NULL CHECK(state IN ('claimed','sending','unconfirmed','applied')),consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(rule_id,slot_id),UNIQUE(rule_id,tick_start),CHECK(window_end>window_start),CHECK(after_bid<=max_bid)
);
CREATE UNIQUE INDEX live_one_open_attempt ON kits_autobid_live_private.attempt(rule_id) WHERE state IN ('claimed','sending','unconfirmed');
-- Enforce monotonically versioned settings even if a future server edit path
-- accidentally forgets. A pure stop/start flag change is deliberately allowed
-- without accepting a new consent; all other fields, including reference_bid
-- added later, require exactly one revision increment.
CREATE FUNCTION kits_autobid_live_private.enforce_rule_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.revision<OLD.revision OR NEW.revision>OLD.revision+1 OR ((to_jsonb(NEW)-ARRAY['revision','enabled','generation']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['revision','enabled','generation']) AND NEW.revision<>OLD.revision+1) OR NEW.generation<>OLD.generation THEN RAISE EXCEPTION 'live_rule_revision_required' USING ERRCODE='23514';END IF;
 IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN NEW.generation:=OLD.generation+1;END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER live_rule_version_guard BEFORE UPDATE ON kits_autobid_live_private.rule FOR EACH ROW EXECUTE FUNCTION kits_autobid_live_private.enforce_rule_revision();
CREATE FUNCTION kits_autobid_live_private.bump_control_generation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN IF NEW.generation<>OLD.generation THEN RAISE EXCEPTION 'invalid_generation' USING ERRCODE='23514';END IF;IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN NEW.generation:=OLD.generation+1;END IF;RETURN NEW;END $$;
CREATE TRIGGER live_control_generation BEFORE UPDATE ON kits_autobid_live_private.control FOR EACH ROW EXECUTE FUNCTION kits_autobid_live_private.bump_control_generation();
ALTER TABLE kits_autobid_live_private.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_private.rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_private.assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_private.live_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_private.attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;

-- Caller is a server worker; operator identity comes from a private assignment
-- and the current protected registry, never from a browser or mock consent.
-- Lock order must be used by future stop/revoke/unlink and rule edit paths.
CREATE FUNCTION kits_autobid_live_private.guard(p_rule uuid,p_revision bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype;a kits_autobid_live_private.assignment%rowtype;c kitsnode_ads_private.connections%rowtype;member uuid;
BEGIN
 PERFORM 1 FROM kits_autobid_live_private.control WHERE id AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton AND ready FOR SHARE;IF NOT FOUND THEN RETURN false;END IF;
 LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE;
 SELECT * INTO a FROM kits_autobid_live_private.assignment WHERE rule_id=p_rule AND enabled;IF NOT FOUND THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=a.operator_id) THEN RETURN false;END IF;
 -- Match the existing account access reservation before acquiring user locks.
 -- No account-withdrawal operation is created by this migration.
 FOR member IN SELECT DISTINCT x FROM unnest(ARRAY[r.owner_id,a.operator_id]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(member::text,0));
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=member) THEN RETURN false;END IF;
 END LOOP;
 PERFORM 1 FROM auth.users WHERE id IN (r.owner_id,a.operator_id) AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM auth.users WHERE id IN (r.owner_id,a.operator_id) AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()))<>(CASE WHEN r.owner_id=a.operator_id THEN 1 ELSE 2 END) THEN RETURN false;END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=r.connection_id AND user_id=r.owner_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM r.customer_id OR c.revision IS DISTINCT FROM r.connection_revision OR c.write_verified IS DISTINCT FROM true THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule AND revision=p_revision AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 IF c.id IS DISTINCT FROM r.connection_id OR c.user_id IS DISTINCT FROM r.owner_id OR c.customer_id IS DISTINCT FROM r.customer_id OR c.revision IS DISTINCT FROM r.connection_revision THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_private.assignment WHERE rule_id=p_rule AND operator_id=a.operator_id AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_private.live_authorization WHERE rule_id=p_rule AND owner_id=r.owner_id AND rule_revision=r.revision AND connection_id=r.connection_id AND product_id=r.product_id AND policy_version='live-bid-v1' AND active AND revoked_at IS NULL AND accepted_at<=clock_timestamp() FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 RETURN (r.window_start IS NULL OR clock_timestamp()>=r.window_start) AND (r.window_end IS NULL OR clock_timestamp()<r.window_end);
END $$;
CREATE FUNCTION kits_autobid_live_private.claim(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype;
BEGIN
 IF p_id IS NULL OR p_slot IS NULL OR NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 IF p_before NOT BETWEEN 50 AND r.max_bid OR p_before%10<>0 OR p_after NOT BETWEEN 50 AND r.max_bid OR p_after%10<>0 OR abs(p_after-p_before)>r.max_change OR p_before=p_after THEN RETURN false;END IF;
 INSERT INTO kits_autobid_live_private.attempt(id,rule_id,slot_id,rule_revision,control_generation,rule_generation,tick_start,before_bid,after_bid,customer_id,campaign_id,group_id,product_id,max_change,window_start,window_end,max_bid,state) VALUES(p_id,p_rule,p_slot,p_revision,(SELECT generation FROM kits_autobid_live_private.control WHERE id),r.generation,date_trunc('minute',clock_timestamp()),p_before,p_after,r.customer_id,r.campaign_id,r.group_id,r.product_id,r.max_change,r.window_start,r.window_end,r.max_bid,'claimed') ON CONFLICT DO NOTHING;
 RETURN FOUND;
EXCEPTION WHEN not_null_violation OR check_violation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION kits_autobid_live_private.consume(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype; a kits_autobid_live_private.attempt%rowtype;
BEGIN
 IF NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_private.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR a.after_bid IS DISTINCT FROM p_after OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM r.window_start OR a.window_end IS DISTINCT FROM r.window_end OR a.max_bid IS DISTINCT FROM r.max_bid OR a.after_bid>r.max_bid OR clock_timestamp()>=r.window_end THEN RETURN false;END IF;
 UPDATE kits_autobid_live_private.attempt SET state='sending',consumed_at=clock_timestamp() WHERE id=p_id AND state='claimed' AND consumed_at IS NULL;RETURN FOUND;
END $$;
CREATE FUNCTION kits_autobid_live_private.finish(p_id uuid,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- This candidate deliberately cannot record an applied result. A later
 -- reconciliation function must verify provider evidence before doing so.
 IF p_state IS DISTINCT FROM 'unconfirmed' THEN RETURN false;END IF;
 -- A sending process may die after the provider has accepted a request. It is
 -- never released/retried automatically and only an independently verified
 -- success may be recorded by the future trusted reconciliation integration.
 UPDATE kits_autobid_live_private.attempt SET state=p_state WHERE id=p_id AND state='sending' AND consumed_at IS NOT NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA kits_autobid_live_private TO service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_private.claim(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_private.consume(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_private.finish(uuid,text) TO service_role;

-- Source: 23-live-executor-contract-review.sql
-- REVIEW CANDIDATE ONLY; apply only to disposable DB after 22. No deployment,
-- no credentials or provider writes. This establishes the reserve -> durable
-- sending intent -> consume once contract for the isolated executor tests.
-- reference_bid is only a durable comparison value, not evidence of a current
-- provider bid. Integration MUST read and compare a fresh independently
-- authorized provider snapshot before preparing and again before sending;
-- rank data must also come from a separately bound provider observation. This
-- file cannot attest or authorize those observations, and has no real source.
-- Same fields as the persisted operator timetable. Empty means no execution;
-- no mock consent is copied. Rule edits require revision+new live authority.
ALTER TABLE kits_autobid_live_private.rule ADD COLUMN weekly_windows jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE FUNCTION kits_autobid_live_private.weekly_at(p_windows jsonb,p_min int,p_max int,p_now timestamptz) RETURNS jsonb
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
CREATE TABLE kits_autobid_live_private.observed_bid(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_private.rule(id),connection_id uuid NOT NULL,connection_revision bigint NOT NULL,customer_id text NOT NULL,product_id text NOT NULL,rule_revision bigint NOT NULL,control_generation bigint NOT NULL,rule_generation bigint NOT NULL,campaign_id text NOT NULL,group_id text NOT NULL,bid int NOT NULL CHECK(bid BETWEEN 50 AND 100000 AND bid%10=0),observed_at timestamptz NOT NULL);
ALTER TABLE kits_autobid_live_private.observed_bid ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_live_private.observed_bid FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE kits_autobid_live_private.live_authorization ADD COLUMN single_writer_agreement boolean NOT NULL DEFAULT false;
ALTER TABLE kits_autobid_live_private.attempt ALTER COLUMN after_bid DROP NOT NULL;
ALTER TABLE kits_autobid_live_private.attempt DROP CONSTRAINT attempt_state_check;
ALTER TABLE kits_autobid_live_private.attempt ADD CONSTRAINT attempt_state_check CHECK(state IN ('claimed','sending','unconfirmed','applied','blocked','paused','unchanged'));
CREATE FUNCTION kits_autobid_live_private.reserve(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype; observed kits_autobid_live_private.observed_bid%rowtype;w jsonb;
BEGIN
 IF p_id IS NULL OR p_slot IS NULL OR NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 w:=kits_autobid_live_private.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO observed FROM kits_autobid_live_private.observed_bid WHERE rule_id=p_rule FOR UPDATE;
 IF NOT FOUND OR observed.connection_id IS DISTINCT FROM r.connection_id OR observed.connection_revision IS DISTINCT FROM r.connection_revision OR observed.customer_id IS DISTINCT FROM r.customer_id OR observed.product_id IS DISTINCT FROM r.product_id OR observed.rule_revision IS DISTINCT FROM r.revision OR observed.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_private.control WHERE id) OR observed.rule_generation IS DISTINCT FROM r.generation OR observed.campaign_id IS DISTINCT FROM r.campaign_id OR observed.group_id IS DISTINCT FROM r.group_id OR observed.bid>(w->'value'->>'maxBid')::int OR observed.observed_at>clock_timestamp() OR observed.observed_at<clock_timestamp()-interval '30 seconds' OR NOT EXISTS(SELECT 1 FROM kits_autobid_live_private.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN NULL;END IF;
 INSERT INTO kits_autobid_live_private.attempt(id,rule_id,slot_id,rule_revision,control_generation,rule_generation,tick_start,before_bid,after_bid,customer_id,campaign_id,group_id,product_id,max_change,window_start,window_end,max_bid,state) VALUES(p_id,p_rule,p_slot,p_revision,(SELECT generation FROM kits_autobid_live_private.control WHERE id),r.generation,date_trunc('minute',clock_timestamp()),observed.bid,NULL,r.customer_id,r.campaign_id,r.group_id,r.product_id,r.max_change,(w->>'startAt')::timestamptz,(w->>'endAt')::timestamptz,(w->'value'->>'maxBid')::int,'claimed') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('attemptId',p_id,'ruleId',p_rule,'slotId',p_slot,'ruleVersion',p_revision,'customerId',r.customer_id,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'confirmedBid',observed.bid,'minBid',50,'maxBid',r.max_bid,'maxChange',r.max_change,'singleWriterAgreement',true,'windows',r.weekly_windows);
END $$;
CREATE FUNCTION kits_autobid_live_private.mark_sending(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype;a kits_autobid_live_private.attempt%rowtype;w jsonb;
BEGIN
 IF NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 w:=kits_autobid_live_private.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_live_private.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_private.observed_bid WHERE rule_id=p_rule AND connection_id=r.connection_id AND connection_revision=r.connection_revision AND customer_id=r.customer_id AND product_id=r.product_id AND rule_revision=r.revision AND control_generation=(SELECT generation FROM kits_autobid_live_private.control WHERE id) AND rule_generation=r.generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND bid=p_before AND observed_at<=clock_timestamp() AND observed_at>=clock_timestamp()-interval '30 seconds' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_private.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR p_after IS NULL OR p_after NOT BETWEEN 50 AND (w->'value'->>'maxBid')::int OR p_after%10<>0 OR p_after=p_before OR abs(p_after-p_before)>r.max_change OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM (w->>'startAt')::timestamptz OR a.window_end IS DISTINCT FROM (w->>'endAt')::timestamptz OR a.max_bid IS DISTINCT FROM (w->'value'->>'maxBid')::int THEN RETURN false;END IF;
 UPDATE kits_autobid_live_private.attempt SET state='sending',after_bid=p_after WHERE id=p_id AND state='claimed';RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION kits_autobid_live_private.consume(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype;a kits_autobid_live_private.attempt%rowtype;w jsonb;
BEGIN
 IF NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 w:=kits_autobid_live_private.weekly_at(r.weekly_windows,50,r.max_bid,clock_timestamp());IF w IS NULL THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_live_private.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_private.observed_bid WHERE rule_id=p_rule AND connection_id=r.connection_id AND connection_revision=r.connection_revision AND customer_id=r.customer_id AND product_id=r.product_id AND rule_revision=r.revision AND control_generation=(SELECT generation FROM kits_autobid_live_private.control WHERE id) AND rule_generation=r.generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND bid=p_before AND observed_at<=clock_timestamp() AND observed_at>=clock_timestamp()-interval '30 seconds' FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_private.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR a.after_bid IS DISTINCT FROM p_after OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM (w->>'startAt')::timestamptz OR a.window_end IS DISTINCT FROM (w->>'endAt')::timestamptz OR a.max_bid IS DISTINCT FROM (w->'value'->>'maxBid')::int OR a.after_bid>(w->'value'->>'maxBid')::int OR clock_timestamp()>=(w->>'endAt')::timestamptz THEN RETURN false;END IF;
 UPDATE kits_autobid_live_private.attempt SET consumed_at=clock_timestamp() WHERE id=p_id AND state='sending' AND consumed_at IS NULL;RETURN FOUND;
END $$;
CREATE FUNCTION kits_autobid_live_private.load_sending(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a kits_autobid_live_private.attempt%rowtype;
BEGIN
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id;IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL OR NOT kits_autobid_live_private.guard(a.rule_id,a.rule_revision) THEN RETURN NULL;END IF;
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id FOR UPDATE;IF NOT FOUND OR a.state<>'sending' OR a.consumed_at IS NOT NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('state',a.state,'executionAuthorized',true,'attemptId',a.id,'ruleId',a.rule_id,'slotId',a.slot_id,'ruleVersion',a.rule_revision,'customerId',a.customer_id,'campaignId',a.campaign_id,'groupId',a.group_id,'productId',a.product_id,'expectedBid',a.before_bid,'newBid',a.after_bid,'windowStartsAtMs',(extract(epoch from a.window_start)*1000)::bigint,'windowEndsAtMs',(extract(epoch from a.window_end)*1000)::bigint,'windowMaxBid',a.max_bid);
END $$;
CREATE OR REPLACE FUNCTION kits_autobid_live_private.finish(p_id uuid,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a kits_autobid_live_private.attempt%rowtype;
BEGIN
 SELECT * INTO a FROM kits_autobid_live_private.attempt WHERE id=p_id FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 -- Before sending, an ordinary blocked/unchanged outcome is safe to close.
 -- After durable sending intent, only unconfirmed can close this transition;
 -- even a provider success cannot release the hold without a later reviewed
 -- evidence-verification function. Returning false preserves the hold.
 IF a.state='claimed' AND p_state IN ('blocked','paused','unchanged') THEN
  UPDATE kits_autobid_live_private.attempt SET state=p_state WHERE id=p_id;RETURN true;
 END IF;
 IF a.state='sending' AND p_state='unconfirmed' THEN UPDATE kits_autobid_live_private.attempt SET state='unconfirmed' WHERE id=p_id;RETURN true;END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.weekly_at(jsonb,int,int,timestamptz),kits_autobid_live_private.reserve(uuid,uuid,uuid,bigint),kits_autobid_live_private.mark_sending(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_private.load_sending(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_private.reserve(uuid,uuid,uuid,bigint),kits_autobid_live_private.mark_sending(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_private.load_sending(uuid) TO service_role;

-- Source: 24-live-observation-store-review.sql
-- ISOLATED REVIEW ONLY. Do not apply in production. This service-only function
-- binds and orders observations; it CANNOT prove their Naver provenance. The
-- caller must be an independently reviewed read-only provider adapter.
CREATE FUNCTION kits_autobid_live_private.store_observed_bid(
 p_rule uuid,p_revision bigint,p_control_generation bigint,p_rule_generation bigint,p_connection uuid,p_connection_revision bigint,
 p_customer text,p_campaign text,p_group text,p_product text,p_bid integer,p_observed_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_private.rule%rowtype;
BEGIN
 IF p_rule IS NULL OR p_revision IS NULL OR p_control_generation IS NULL OR p_rule_generation IS NULL OR p_connection IS NULL OR p_connection_revision IS NULL OR p_customer IS NULL OR p_campaign IS NULL OR p_group IS NULL OR p_product IS NULL OR p_bid IS NULL OR p_observed_at IS NULL OR p_bid NOT BETWEEN 50 AND 100000 OR p_bid%10<>0 OR p_observed_at>clock_timestamp() OR p_observed_at<clock_timestamp()-interval '30 seconds' THEN RETURN false;END IF;
 -- guard obtains control, owner, connection, assignment, live consent and
 -- rule locks in the same order as reserve/consume. Recheck time under locks.
 IF NOT kits_autobid_live_private.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule;
 IF (SELECT generation FROM kits_autobid_live_private.control WHERE id) IS DISTINCT FROM p_control_generation OR r.generation IS DISTINCT FROM p_rule_generation OR r.connection_id IS DISTINCT FROM p_connection OR r.connection_revision IS DISTINCT FROM p_connection_revision OR r.customer_id IS DISTINCT FROM p_customer OR r.campaign_id IS DISTINCT FROM p_campaign OR r.group_id IS DISTINCT FROM p_group OR r.product_id IS DISTINCT FROM p_product OR p_observed_at>clock_timestamp() OR p_observed_at<clock_timestamp()-interval '30 seconds' OR NOT EXISTS(SELECT 1 FROM kits_autobid_live_private.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 INSERT INTO kits_autobid_live_private.observed_bid(rule_id,connection_id,connection_revision,customer_id,product_id,rule_revision,control_generation,rule_generation,campaign_id,group_id,bid,observed_at)
 VALUES(p_rule,p_connection,p_connection_revision,p_customer,p_product,p_revision,p_control_generation,p_rule_generation,p_campaign,p_group,p_bid,p_observed_at)
 ON CONFLICT(rule_id) DO UPDATE SET connection_id=excluded.connection_id,connection_revision=excluded.connection_revision,customer_id=excluded.customer_id,product_id=excluded.product_id,rule_revision=excluded.rule_revision,control_generation=excluded.control_generation,rule_generation=excluded.rule_generation,campaign_id=excluded.campaign_id,group_id=excluded.group_id,bid=excluded.bid,observed_at=excluded.observed_at
 WHERE kits_autobid_live_private.observed_bid.observed_at<excluded.observed_at;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.store_observed_bid(uuid,bigint,bigint,bigint,uuid,bigint,text,text,text,text,integer,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_private.store_observed_bid(uuid,bigint,bigint,bigint,uuid,bigint,text,text,text,text,integer,timestamptz) TO service_role;

-- Source: 25-live-ten-minute-uniqueness-review.sql
-- ISOLATED REVIEW CANDIDATE ONLY. Never apply directly to production.
-- Complement, do not replace, minute-level DB time checks in reserve,
-- mark_sending and consume. All historic attempts, including failed and
-- unconfirmed attempts, retain the bucket and cannot be silently retried.
-- Existing duplicate buckets cause this migration to fail; no data is deleted.
CREATE UNIQUE INDEX live_attempt_one_per_ten_minute_rule_review
 ON kits_autobid_live_private.attempt
 (rule_id, date_bin('10 minutes'::interval, tick_start, '2000-01-01 00:00:00+00'::timestamptz));

-- Source: 26-live-timed-reserve-review.sql
-- ISOLATED REVIEW CANDIDATE ONLY, requires 22/23/25. DO NOT DEPLOY.
-- This fences timing and delegates authorization/observation to 23. It does
-- not implement provider bid-adjustment or campaign-budget verification.
CREATE FUNCTION kits_autobid_live_private.timed_clock() RETURNS timestamptz
 LANGUAGE sql VOLATILE SET search_path='' AS $$ SELECT pg_catalog.clock_timestamp() $$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.timed_clock() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_autobid_live_private.reserve_timed(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_tick_ms bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t timestamptz;started timestamptz;bucket timestamptz;result jsonb;r kits_autobid_live_private.rule%rowtype;
BEGIN
 IF p_id IS NULL OR p_rule IS NULL OR p_slot IS NULL OR p_revision IS NULL OR p_tick_ms IS NULL THEN RETURN NULL;END IF;
 t:=kits_autobid_live_private.timed_clock();bucket:=pg_catalog.date_bin('10 minutes'::interval,t,'2000-01-01 00:00:00+00'::timestamptz);
 started:=t;
 IF p_tick_ms<>(extract(epoch from bucket)*1000)::bigint OR t>=bucket+interval '1 minute' THEN RETURN NULL;END IF;
 -- A subtransaction rolls back the claim if DB time expires while locks wait.
 BEGIN
  result:=kits_autobid_live_private.reserve(p_id,p_rule,p_slot,p_revision);
  IF result IS NULL THEN RETURN NULL;END IF;
  SELECT * INTO r FROM kits_autobid_live_private.rule WHERE id=p_rule FOR UPDATE;
  t:=kits_autobid_live_private.timed_clock();
  IF r.max_bid IS DISTINCT FROM 10000 OR r.max_change IS DISTINCT FROM 50 OR t<started OR t>=bucket+interval '1 minute' THEN RAISE EXCEPTION 'timed_reservation_expired' USING ERRCODE='P0001';END IF;
  RETURN result||jsonb_build_object('tick',p_tick_ms);
 EXCEPTION WHEN raise_exception THEN RETURN NULL;
 END;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.reserve_timed(uuid,uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION kits_autobid_live_private.reserve(uuid,uuid,uuid,bigint) FROM service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_private.reserve_timed(uuid,uuid,uuid,bigint,bigint) TO service_role;

-- Inert foundation: all invocation and table access remain closed. A later,
-- separately reviewed migration must implement and bind verified provenance,
-- campaign budget, effective price, stop and consent before granting access.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SCHEMA kits_autobid_live_private FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
