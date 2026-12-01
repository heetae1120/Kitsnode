-- Isolated prototype: no network, scheduler or bid writer; never a migration.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_live_consent_candidate.core_gate(id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO kits_live_consent_candidate.core_gate(id) VALUES(true);
CREATE TABLE kits_live_consent_candidate.core_state(scope_id uuid PRIMARY KEY REFERENCES kits_live_consent_candidate.rule(id),running boolean NOT NULL DEFAULT false,control_version bigint NOT NULL DEFAULT 0 CHECK(control_version>=0),rule_revision bigint NOT NULL CHECK(rule_revision>=0));
CREATE TABLE kits_live_consent_candidate.core_operation(id uuid PRIMARY KEY,scope_id uuid NOT NULL,actor_id uuid NOT NULL,action text NOT NULL CHECK(action IN ('start','stop')),expected_rule bigint,expected_control bigint,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE kits_live_consent_candidate.core_attempt(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES kits_live_consent_candidate.rule(id),control_version bigint NOT NULL,rule_revision bigint NOT NULL,slot_ms bigint NOT NULL,min_bid integer NOT NULL,max_bid integer NOT NULL,max_change integer NOT NULL,state text NOT NULL CHECK(state IN ('in_flight','completed','uncertain')),current_bid integer,proposed_bid integer,after_stop boolean,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,UNIQUE(scope_id,slot_ms));
ALTER TABLE kits_live_consent_candidate.core_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.core_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.core_operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.core_attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_live_consent_candidate.core_gate,kits_live_consent_candidate.core_state,kits_live_consent_candidate.core_operation,kits_live_consent_candidate.core_attempt FROM PUBLIC,anon,authenticated,service_role;
-- Same order as rule management: sorted member advisory locks, auth rows,
-- connection, rule, state. NOWAIT turns legacy reversed locks into rejection.
CREATE FUNCTION kits_live_consent_candidate.core_actor_scope(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_start boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid; person uuid; conn uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_scope IS NULL OR p_start IS NULL THEN RETURN false; END IF;
 SELECT owner_id,connection_id INTO owner,conn FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 IF owner IS NULL THEN RETURN false; END IF;
 IF p_start OR p_actor<>owner THEN PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators); END IF;
 FOR person IN SELECT DISTINCT x FROM unnest(ARRAY[p_actor,owner]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(person::text,0));
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=person) THEN RETURN false; END IF;
 END LOOP;
 PERFORM 1 FROM auth.users WHERE id IN (p_actor,owner) ORDER BY id FOR UPDATE NOWAIT;
 IF (SELECT count(*) FROM auth.users WHERE id IN (p_actor,owner) AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()))<>(CASE WHEN p_actor=owner THEN 1 ELSE 2 END) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT;IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE id=conn AND user_id=owner FOR UPDATE NOWAIT;
 IF p_start AND NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kits_live_consent_candidate.rule WHERE id=p_scope AND owner_id=owner AND connection_id=conn FOR UPDATE NOWAIT;
 RETURN FOUND;
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.core_actor_scope(uuid,uuid,uuid[],uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_autobid_core_control_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_action text,p_operation uuid,p_expected_rule bigint,p_expected_control bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; s kits_live_consent_candidate.core_state%rowtype; e kits_live_consent_candidate.core_operation%rowtype; flight boolean;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('start','stop') OR p_operation IS NULL OR (p_action='start' AND (p_expected_rule IS NULL OR p_expected_control IS NULL OR p_expected_rule<0 OR p_expected_control<0)) OR (p_action='stop' AND (p_expected_rule IS NOT NULL OR p_expected_control IS NOT NULL)) THEN RETURN NULL; END IF;
 IF NOT kits_live_consent_candidate.core_actor_scope(p_actor,p_session,p_operators,p_scope,p_action='start') THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 INSERT INTO kits_live_consent_candidate.core_state(scope_id,rule_revision) VALUES(p_scope,r.revision) ON CONFLICT DO NOTHING;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO e FROM kits_live_consent_candidate.core_operation WHERE id=p_operation;
 IF FOUND THEN
  IF e.scope_id<>p_scope OR e.actor_id<>p_actor OR e.action<>p_action OR e.expected_rule IS DISTINCT FROM p_expected_rule OR e.expected_control IS DISTINCT FROM p_expected_control THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled','replayed',true);
 END IF;
 IF p_action='start' THEN
  IF NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.core_gate WHERE id FOR SHARE),false) OR s.control_version<>p_expected_control OR r.revision<>p_expected_rule OR s.rule_revision<>r.revision OR s.running OR EXISTS(SELECT 1 FROM kits_live_consent_candidate.core_attempt WHERE scope_id=p_scope AND state IN ('in_flight','uncertain')) OR NOT public.kits_autobid_live_consent_guard_candidate(p_scope,r.revision) THEN RETURN NULL; END IF;
 END IF;
 UPDATE kits_live_consent_candidate.core_state SET running=(p_action='start'),control_version=control_version+1,rule_revision=r.revision WHERE scope_id=p_scope;
 INSERT INTO kits_live_consent_candidate.core_operation(id,scope_id,actor_id,action,expected_rule,expected_control) VALUES(p_operation,p_scope,p_actor,p_action,p_expected_rule,p_expected_control);
 SELECT EXISTS(SELECT 1 FROM kits_live_consent_candidate.core_attempt WHERE scope_id=p_scope AND state='in_flight') INTO flight;
 RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled','replayed',false,'inFlight',flight);
END $$;
-- Saving settings invalidates any prior start and prevents an old queued start.
CREATE FUNCTION kits_live_consent_candidate.core_rule_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.revision<>OLD.revision THEN UPDATE kits_live_consent_candidate.core_state SET running=false,control_version=control_version+1,rule_revision=NEW.revision WHERE scope_id=NEW.id; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.core_rule_changed() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_core_rule_changed AFTER UPDATE OF revision ON kits_live_consent_candidate.rule FOR EACH ROW EXECUTE FUNCTION kits_live_consent_candidate.core_rule_changed();
-- Synthetic in-flight records only; cannot contact a provider. DB validates
-- controls and the accepted rule at claim. No manual retry of uncertainty.
CREATE FUNCTION public.kits_autobid_core_claim_candidate(p_scope uuid,p_attempt uuid,p_rule bigint,p_control bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid; s kits_live_consent_candidate.core_state%rowtype; r kits_live_consent_candidate.rule%rowtype; tick bigint;
BEGIN
 IF p_scope IS NULL OR p_attempt IS NULL OR p_rule IS NULL OR p_control IS NULL THEN RETURN false; END IF;
 SELECT owner_id INTO owner FROM kits_live_consent_candidate.rule WHERE id=p_scope; IF owner IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 IF NOT public.kits_autobid_live_consent_guard_candidate(p_scope,p_rule) THEN RETURN false; END IF;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE;
 IF NOT FOUND OR NOT s.running OR s.rule_revision<>p_rule OR s.control_version<>p_control OR NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.core_gate WHERE id FOR SHARE),false) OR EXISTS(SELECT 1 FROM kits_live_consent_candidate.core_attempt WHERE scope_id=p_scope AND state IN ('in_flight','uncertain')) THEN RETURN false; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 tick:=floor(extract(epoch from clock_timestamp())*1000/300000)::bigint*300000;
 INSERT INTO kits_live_consent_candidate.core_attempt(id,scope_id,control_version,rule_revision,slot_ms,min_bid,max_bid,max_change,state) VALUES(p_attempt,p_scope,p_control,p_rule,tick,r.min_bid,r.max_bid,r.max_change,'in_flight') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION public.kits_autobid_core_finish_candidate(p_scope uuid,p_attempt uuid,p_state text,p_current integer,p_proposed integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner uuid; a kits_live_consent_candidate.core_attempt%rowtype; s kits_live_consent_candidate.core_state%rowtype;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('completed','uncertain') OR p_current IS NULL OR (p_state='completed' AND p_proposed IS NULL) OR p_current NOT BETWEEN 50 AND 100000 OR p_current%10<>0 OR (p_proposed IS NOT NULL AND (p_proposed NOT BETWEEN 50 AND 100000 OR p_proposed%10<>0)) THEN RETURN false; END IF;
 SELECT owner_id INTO owner FROM kits_live_consent_candidate.rule WHERE id=p_scope; IF owner IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(owner::text,0));
 PERFORM 1 FROM kits_live_consent_candidate.rule WHERE id=p_scope FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE;
 SELECT * INTO a FROM kits_live_consent_candidate.core_attempt WHERE id=p_attempt AND scope_id=p_scope AND state='in_flight' FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 IF p_state='completed' AND (p_current<a.min_bid OR p_current>a.max_bid OR p_proposed<a.min_bid OR p_proposed>a.max_bid OR abs(p_proposed-p_current)>a.max_change) THEN RETURN false; END IF;
 UPDATE kits_live_consent_candidate.core_attempt SET state=p_state,current_bid=p_current,proposed_bid=p_proposed,after_stop=(NOT s.running OR s.control_version<>a.control_version),finished_at=clock_timestamp() WHERE id=p_attempt;
 IF p_state='uncertain' AND s.running THEN UPDATE kits_live_consent_candidate.core_state SET running=false,control_version=control_version+1 WHERE scope_id=p_scope; END IF;
 RETURN true;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_core_control_candidate(uuid,uuid,uuid[],uuid,text,uuid,bigint,bigint),public.kits_autobid_core_claim_candidate(uuid,uuid,bigint,bigint),public.kits_autobid_core_finish_candidate(uuid,uuid,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
-- Isolated test runs as DB owner; no function is granted to the service role.

CREATE FUNCTION public.kits_autobid_core_status_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; s kits_live_consent_candidate.core_state%rowtype; a kits_live_consent_candidate.core_attempt%rowtype;
BEGIN
 IF NOT kits_live_consent_candidate.core_actor_scope(p_actor,p_session,p_operators,p_scope,false) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope;
 SELECT * INTO a FROM kits_live_consent_candidate.core_attempt WHERE scope_id=p_scope ORDER BY created_at DESC,id DESC LIMIT 1;
 RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled','ruleRevision',r.revision,'controlVersion',coalesce(s.control_version,0),'running',coalesce(s.running,false),'inFlight',EXISTS(SELECT 1 FROM kits_live_consent_candidate.core_attempt WHERE scope_id=p_scope AND state='in_flight'),'latest',CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('state',a.state,'currentBid',a.current_bid,'proposedBid',a.proposed_bid,'afterStop',a.after_stop,'createdAt',a.created_at,'finishedAt',a.finished_at) END);
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_core_status_candidate(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
-- A consent change fences already-started schedules; a replay does not write
-- the consent row and therefore cannot restart or change control state.
CREATE FUNCTION kits_live_consent_candidate.core_consent_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.generation IS DISTINCT FROM OLD.generation THEN
  UPDATE kits_live_consent_candidate.core_state SET running=false,control_version=control_version+1 WHERE scope_id=NEW.scope_id AND running;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.core_consent_changed() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER candidate_core_consent_changed AFTER UPDATE OF generation ON kits_live_consent_candidate.consent FOR EACH ROW EXECUTE FUNCTION kits_live_consent_candidate.core_consent_changed();
