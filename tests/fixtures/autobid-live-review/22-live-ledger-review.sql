-- REVIEW CANDIDATE ONLY: independent of the mock ledger; DO NOT DEPLOY.
-- No provider I/O, schedules, accounts, permissions or actual consent are
-- provisioned. All gates/rules default off. Future deployment requires
-- separate review of consent capture, operator operations and race semantics.
BEGIN;
CREATE SCHEMA kits_autobid_live_candidate;
REVOKE ALL ON SCHEMA kits_autobid_live_candidate FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kits_autobid_live_candidate.control(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0));
INSERT INTO kits_autobid_live_candidate.control(id) VALUES(true);
CREATE TABLE kits_autobid_live_candidate.rule(
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES auth.users(id), connection_id uuid NOT NULL,
 customer_id text NOT NULL CHECK(customer_id ~ '^[1-9][0-9]{0,15}$'), connection_revision bigint NOT NULL CHECK(connection_revision>=0),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0), enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0),
 window_start timestamptz,window_end timestamptz CHECK(window_start IS NULL OR window_end IS NULL OR window_end>window_start),max_bid int NOT NULL CHECK(max_bid BETWEEN 50 AND 100000 AND max_bid%10=0),max_change int NOT NULL CHECK(max_change BETWEEN 10 AND 100000 AND max_change%10=0),
 UNIQUE(connection_id,product_id),UNIQUE(customer_id,product_id)
);
CREATE TABLE kits_autobid_live_candidate.assignment(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_candidate.rule(id),operator_id uuid NOT NULL REFERENCES auth.users(id),enabled boolean NOT NULL DEFAULT false);
-- An empty table cannot authorize anything. Provision only via a separately
-- reviewed real-authorization capture path, never from a mock acknowledgement.
CREATE TABLE kits_autobid_live_candidate.live_authorization(rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_candidate.rule(id),owner_id uuid NOT NULL REFERENCES auth.users(id),rule_revision bigint NOT NULL,connection_id uuid NOT NULL,product_id text NOT NULL,policy_version text NOT NULL CHECK(policy_version='live-bid-v1'),evidence_id uuid NOT NULL,active boolean NOT NULL DEFAULT false,accepted_at timestamptz NOT NULL,revoked_at timestamptz);
CREATE TABLE kits_autobid_live_candidate.attempt(
 id uuid PRIMARY KEY,rule_id uuid NOT NULL REFERENCES kits_autobid_live_candidate.rule(id),slot_id uuid NOT NULL,rule_revision bigint NOT NULL,control_generation bigint NOT NULL,rule_generation bigint NOT NULL,tick_start timestamptz NOT NULL,
 before_bid int NOT NULL CHECK(before_bid BETWEEN 50 AND 100000 AND before_bid%10=0),after_bid int NOT NULL CHECK(after_bid BETWEEN 50 AND 100000 AND after_bid%10=0),
 customer_id text NOT NULL,campaign_id text NOT NULL,group_id text NOT NULL,product_id text NOT NULL,max_change int NOT NULL,
 window_start timestamptz NOT NULL,window_end timestamptz NOT NULL,max_bid int NOT NULL,
 state text NOT NULL CHECK(state IN ('claimed','sending','unconfirmed','applied')),consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(rule_id,slot_id),UNIQUE(rule_id,tick_start),CHECK(window_end>window_start),CHECK(after_bid<=max_bid)
);
CREATE UNIQUE INDEX live_one_open_attempt ON kits_autobid_live_candidate.attempt(rule_id) WHERE state IN ('claimed','sending','unconfirmed');
-- Enforce monotonically versioned settings even if a future server edit path
-- accidentally forgets. A pure stop/start flag change is deliberately allowed
-- without accepting a new consent; all other fields, including reference_bid
-- added later, require exactly one revision increment.
CREATE FUNCTION kits_autobid_live_candidate.enforce_rule_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.revision<OLD.revision OR NEW.revision>OLD.revision+1 OR ((to_jsonb(NEW)-ARRAY['revision','enabled','generation']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['revision','enabled','generation']) AND NEW.revision<>OLD.revision+1) OR NEW.generation<>OLD.generation THEN RAISE EXCEPTION 'live_rule_revision_required' USING ERRCODE='23514';END IF;
 IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN NEW.generation:=OLD.generation+1;END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER live_rule_version_guard BEFORE UPDATE ON kits_autobid_live_candidate.rule FOR EACH ROW EXECUTE FUNCTION kits_autobid_live_candidate.enforce_rule_revision();
CREATE FUNCTION kits_autobid_live_candidate.bump_control_generation() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN IF NEW.generation<>OLD.generation THEN RAISE EXCEPTION 'invalid_generation' USING ERRCODE='23514';END IF;IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN NEW.generation:=OLD.generation+1;END IF;RETURN NEW;END $$;
CREATE TRIGGER live_control_generation BEFORE UPDATE ON kits_autobid_live_candidate.control FOR EACH ROW EXECUTE FUNCTION kits_autobid_live_candidate.bump_control_generation();
ALTER TABLE kits_autobid_live_candidate.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_candidate.rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_candidate.assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_candidate.live_authorization ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_live_candidate.attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_autobid_live_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Caller is a server worker; operator identity comes from a private assignment
-- and the current protected registry, never from a browser or mock consent.
-- Lock order must be used by future stop/revoke/unlink and rule edit paths.
CREATE FUNCTION kits_autobid_live_candidate.guard(p_rule uuid,p_revision bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype;a kits_autobid_live_candidate.assignment%rowtype;c kitsnode_ads_private.connections%rowtype;member uuid;
BEGIN
 PERFORM 1 FROM kits_autobid_live_candidate.control WHERE id AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton AND ready FOR SHARE;IF NOT FOUND THEN RETURN false;END IF;
 LOCK TABLE kitsnode_member_private.protected_admin_subjects IN SHARE MODE;
 SELECT * INTO a FROM kits_autobid_live_candidate.assignment WHERE rule_id=p_rule AND enabled;IF NOT FOUND THEN RETURN false;END IF;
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
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule AND revision=p_revision AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 IF c.id IS DISTINCT FROM r.connection_id OR c.user_id IS DISTINCT FROM r.owner_id OR c.customer_id IS DISTINCT FROM r.customer_id OR c.revision IS DISTINCT FROM r.connection_revision THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_candidate.assignment WHERE rule_id=p_rule AND operator_id=a.operator_id AND enabled FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM kits_autobid_live_candidate.live_authorization WHERE rule_id=p_rule AND owner_id=r.owner_id AND rule_revision=r.revision AND connection_id=r.connection_id AND product_id=r.product_id AND policy_version='live-bid-v1' AND active AND revoked_at IS NULL AND accepted_at<=clock_timestamp() FOR UPDATE;IF NOT FOUND THEN RETURN false;END IF;
 RETURN (r.window_start IS NULL OR clock_timestamp()>=r.window_start) AND (r.window_end IS NULL OR clock_timestamp()<r.window_end);
END $$;
CREATE FUNCTION kits_autobid_live_candidate.claim(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype;
BEGIN
 IF p_id IS NULL OR p_slot IS NULL OR NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 IF p_before NOT BETWEEN 50 AND r.max_bid OR p_before%10<>0 OR p_after NOT BETWEEN 50 AND r.max_bid OR p_after%10<>0 OR abs(p_after-p_before)>r.max_change OR p_before=p_after THEN RETURN false;END IF;
 INSERT INTO kits_autobid_live_candidate.attempt(id,rule_id,slot_id,rule_revision,control_generation,rule_generation,tick_start,before_bid,after_bid,customer_id,campaign_id,group_id,product_id,max_change,window_start,window_end,max_bid,state) VALUES(p_id,p_rule,p_slot,p_revision,(SELECT generation FROM kits_autobid_live_candidate.control WHERE id),r.generation,date_trunc('minute',clock_timestamp()),p_before,p_after,r.customer_id,r.campaign_id,r.group_id,r.product_id,r.max_change,r.window_start,r.window_end,r.max_bid,'claimed') ON CONFLICT DO NOTHING;
 RETURN FOUND;
EXCEPTION WHEN not_null_violation OR check_violation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION kits_autobid_live_candidate.consume(p_id uuid,p_rule uuid,p_slot uuid,p_revision bigint,p_before int,p_after int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype; a kits_autobid_live_candidate.attempt%rowtype;
BEGIN
 IF NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 SELECT * INTO a FROM kits_autobid_live_candidate.attempt WHERE id=p_id AND rule_id=p_rule AND slot_id=p_slot AND rule_revision=p_revision FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' OR a.consumed_at IS NOT NULL OR a.control_generation IS DISTINCT FROM (SELECT generation FROM kits_autobid_live_candidate.control WHERE id) OR a.rule_generation IS DISTINCT FROM r.generation OR a.tick_start IS DISTINCT FROM date_trunc('minute',clock_timestamp()) OR a.before_bid IS DISTINCT FROM p_before OR a.after_bid IS DISTINCT FROM p_after OR a.customer_id IS DISTINCT FROM r.customer_id OR a.campaign_id IS DISTINCT FROM r.campaign_id OR a.group_id IS DISTINCT FROM r.group_id OR a.product_id IS DISTINCT FROM r.product_id OR a.max_change IS DISTINCT FROM r.max_change OR a.window_start IS DISTINCT FROM r.window_start OR a.window_end IS DISTINCT FROM r.window_end OR a.max_bid IS DISTINCT FROM r.max_bid OR a.after_bid>r.max_bid OR clock_timestamp()>=r.window_end THEN RETURN false;END IF;
 UPDATE kits_autobid_live_candidate.attempt SET state='sending',consumed_at=clock_timestamp() WHERE id=p_id AND state='claimed' AND consumed_at IS NULL;RETURN FOUND;
END $$;
CREATE FUNCTION kits_autobid_live_candidate.finish(p_id uuid,p_state text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- This candidate deliberately cannot record an applied result. A later
 -- reconciliation function must verify provider evidence before doing so.
 IF p_state IS DISTINCT FROM 'unconfirmed' THEN RETURN false;END IF;
 -- A sending process may die after the provider has accepted a request. It is
 -- never released/retried automatically and only an independently verified
 -- success may be recorded by the future trusted reconciliation integration.
 UPDATE kits_autobid_live_candidate.attempt SET state=p_state WHERE id=p_id AND state='sending' AND consumed_at IS NOT NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kits_autobid_live_candidate FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA kits_autobid_live_candidate TO service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_candidate.claim(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_candidate.consume(uuid,uuid,uuid,bigint,int,int),kits_autobid_live_candidate.finish(uuid,text) TO service_role;
COMMIT;
