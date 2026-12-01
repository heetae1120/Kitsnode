-- Isolated-only lifecycle integration for the synthetic member-consent ledger.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_autobid_schedule_private.test_retained_consent(id uuid PRIMARY KEY, action text NOT NULL, policy_version text NOT NULL, policy_digest text NOT NULL, created_at timestamptz NOT NULL);
REVOKE ALL ON kits_autobid_schedule_private.test_retained_consent FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION kits_autobid_schedule_private.test_before_auth_delete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE alias_id uuid:=gen_random_uuid();
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('test-autobid-retention',0)) OR NOT pg_try_advisory_xact_lock(hashtextextended(OLD.id::text,0)) THEN RAISE EXCEPTION 'autobid_busy' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 -- Unexpected cross-owner references cannot be silently attributed or erased.
 IF EXISTS(SELECT 1 FROM kits_autobid_schedule_private.test_consent_events e LEFT JOIN kits_autobid_schedule_private.scope s ON s.id=e.scope_id WHERE (e.owner_id=OLD.id AND (s.id IS NULL OR s.owner_id<>OLD.id)) OR (s.owner_id=OLD.id AND e.owner_id<>OLD.id)) THEN RAISE EXCEPTION 'ambiguous_consent_reference'; END IF;
 IF EXISTS(SELECT 1 FROM kits_autobid_schedule_private.test_consent c LEFT JOIN kits_autobid_schedule_private.scope s ON s.id=c.scope_id WHERE (c.owner_id=OLD.id AND (s.id IS NULL OR s.owner_id<>OLD.id)) OR (s.owner_id=OLD.id AND c.owner_id IS DISTINCT FROM OLD.id)) THEN RAISE EXCEPTION 'ambiguous_consent_binding'; END IF;
 INSERT INTO kits_autobid_schedule_private.test_retained_consent SELECT gen_random_uuid(),e.action,e.policy_version,e.policy_digest,e.created_at FROM kits_autobid_schedule_private.test_consent_events e WHERE e.owner_id=OLD.id;
 DELETE FROM kits_autobid_schedule_private.test_consent_events WHERE owner_id=OLD.id;
 INSERT INTO kits_autobid_schedule_private.test_retained_result SELECT gen_random_uuid(),c.result FROM kits_autobid_schedule_private.mock_claim c JOIN kits_autobid_schedule_private.scope s ON s.id=c.scope_id WHERE s.owner_id=OLD.id AND c.state='recorded' AND c.result IS NOT NULL;
 DELETE FROM kits_autobid_schedule_private.mock_claim WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.test_consent WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.audit WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.assignment WHERE actor_id=OLD.id OR scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id;
 UPDATE kits_autobid_schedule_private.audit SET actor_id=alias_id WHERE actor_id=OLD.id;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_before_auth_delete() FROM PUBLIC,anon,authenticated,service_role;
