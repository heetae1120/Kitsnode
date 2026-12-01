-- Isolated candidate only; no production RPC, trigger, or bid execution grant.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_live_consent_candidate.lifecycle_event(id uuid PRIMARY KEY,scope_id uuid NOT NULL,owner_id uuid NOT NULL,action text NOT NULL CHECK(action='disconnect'),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE kits_live_consent_candidate.retained_event(id uuid PRIMARY KEY,owner_pseudonym uuid NOT NULL,action text NOT NULL,policy_version text,policy_hash text,terms_summary jsonb,created_at timestamptz NOT NULL,expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '1 year'));
ALTER TABLE kits_live_consent_candidate.lifecycle_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_live_consent_candidate.retained_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_live_consent_candidate.lifecycle_event,kits_live_consent_candidate.retained_event FROM PUBLIC,anon,authenticated,service_role;
-- Caller supplies only a subject verified by a trusted server; DB checks owner.
CREATE FUNCTION kits_live_consent_candidate.test_disconnect(p_owner uuid,p_connection uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 PERFORM 1 FROM auth.users WHERE id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kits_live_consent_candidate.control WHERE id FOR SHARE;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE id=p_connection AND user_id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 FOR r IN SELECT id FROM kits_live_consent_candidate.rule WHERE owner_id=p_owner AND connection_id=p_connection ORDER BY id FOR UPDATE LOOP
  IF EXISTS(SELECT 1 FROM kits_live_consent_candidate.consent c WHERE c.scope_id=r.id AND (c.owner_id<>p_owner OR c.connection_id<>p_connection)) OR EXISTS(SELECT 1 FROM kits_live_consent_candidate.event e WHERE e.scope_id=r.id AND e.owner_id<>p_owner) THEN RAISE EXCEPTION 'ambiguous_live_reference'; END IF;
  UPDATE kits_live_consent_candidate.consent SET active=false,generation=generation+1,changed_at=clock_timestamp() WHERE scope_id=r.id;
  UPDATE kits_live_consent_candidate.rule SET active=false,revision=revision+1 WHERE id=r.id AND active;
  INSERT INTO kits_live_consent_candidate.lifecycle_event VALUES(gen_random_uuid(),r.id,p_owner,'disconnect',clock_timestamp());
 END LOOP;
 IF NOT public.kits_ads_disconnect(p_owner,p_connection) THEN RAISE EXCEPTION 'disconnect_failed'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.test_disconnect(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Existing withdrawal locks auth row first. This wrapper takes the same member
-- lock as consent before calling the unchanged direct withdrawal function.
CREATE FUNCTION kits_live_consent_candidate.test_withdraw(p_owner uuid,p_operators uuid[]) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 PERFORM 1 FROM kits_live_consent_candidate.control WHERE id FOR SHARE;
 RETURN public.kits_customer_withdraw_direct(p_owner,p_operators);
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.test_withdraw(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_live_consent_candidate.test_auth_cleanup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE alias_id uuid:=gen_random_uuid();
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('test-live-rule-retention',0)) OR NOT pg_try_advisory_xact_lock(hashtextextended(OLD.id::text,0)) THEN RAISE EXCEPTION 'live_retention_busy' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM kits_live_consent_candidate.rule WHERE owner_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 IF EXISTS(SELECT 1 FROM kits_live_consent_candidate.consent c LEFT JOIN kits_live_consent_candidate.rule r ON r.id=c.scope_id WHERE (c.owner_id=OLD.id AND (r.id IS NULL OR r.owner_id<>OLD.id)) OR (r.owner_id=OLD.id AND c.owner_id<>OLD.id)) OR EXISTS(SELECT 1 FROM kits_live_consent_candidate.event e LEFT JOIN kits_live_consent_candidate.rule r ON r.id=e.scope_id WHERE (e.owner_id=OLD.id AND (r.id IS NULL OR r.owner_id<>OLD.id)) OR (r.owner_id=OLD.id AND e.owner_id<>OLD.id)) OR EXISTS(SELECT 1 FROM kits_live_consent_candidate.lifecycle_event e LEFT JOIN kits_live_consent_candidate.rule r ON r.id=e.scope_id WHERE (e.owner_id=OLD.id AND (r.id IS NULL OR r.owner_id<>OLD.id)) OR (r.owner_id=OLD.id AND e.owner_id<>OLD.id)) THEN RAISE EXCEPTION 'ambiguous_live_reference'; END IF;
 INSERT INTO kits_live_consent_candidate.retained_event(id,owner_pseudonym,action,policy_version,policy_hash,terms_summary,created_at) SELECT gen_random_uuid(),alias_id,e.action,e.policy_version,e.policy_hash,CASE WHEN e.terms IS NULL THEN NULL ELSE jsonb_build_object('minBid',e.terms->'minBid','maxBid',e.terms->'maxBid','maxChange',e.terms->'maxChange','windows',e.terms->'windows') END,e.created_at FROM kits_live_consent_candidate.event e WHERE e.owner_id=OLD.id;
 INSERT INTO kits_live_consent_candidate.retained_event(id,owner_pseudonym,action,policy_version,policy_hash,terms_summary,created_at) SELECT gen_random_uuid(),alias_id,e.action,NULL,NULL,NULL,e.created_at FROM kits_live_consent_candidate.lifecycle_event e WHERE e.owner_id=OLD.id;
 DELETE FROM kits_live_consent_candidate.event WHERE owner_id=OLD.id;
 DELETE FROM kits_live_consent_candidate.lifecycle_event WHERE owner_id=OLD.id;
 DELETE FROM kits_live_consent_candidate.consent WHERE owner_id=OLD.id;
 DELETE FROM kits_live_consent_candidate.rule WHERE owner_id=OLD.id;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.test_auth_cleanup() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER test_live_rule_cleanup BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION kits_live_consent_candidate.test_auth_cleanup();
-- Review-only bounded purge; database time controls eligibility. No public
-- grant, scheduler or caller-supplied time. Active-member events are separate.
CREATE FUNCTION kits_live_consent_candidate.test_purge_expired(p_limit integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'invalid_batch'; END IF;
 WITH expired AS (SELECT id FROM kits_live_consent_candidate.retained_event WHERE expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED)
 DELETE FROM kits_live_consent_candidate.retained_event r USING expired e WHERE r.id=e.id;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION kits_live_consent_candidate.test_purge_expired(integer) FROM PUBLIC,anon,authenticated,service_role;
