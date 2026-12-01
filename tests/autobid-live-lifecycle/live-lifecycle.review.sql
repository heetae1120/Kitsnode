-- Disposable, non-authorizing review fixture. Never apply as a migration.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE autobid_live_draft_review.lifecycle_event(id uuid PRIMARY KEY,scope_id uuid NOT NULL,owner_id uuid NOT NULL,action text NOT NULL CHECK(action='disconnect'),generation bigint NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE autobid_live_draft_review.retained_event(id uuid PRIMARY KEY,owner_pseudonym uuid NOT NULL,action text NOT NULL,policy_version text,policy_hash text,rule_revision bigint,terms_summary jsonb,generation bigint NOT NULL,created_at timestamptz NOT NULL);
ALTER TABLE autobid_live_draft_review.lifecycle_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE autobid_live_draft_review.retained_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON autobid_live_draft_review.lifecycle_event,autobid_live_draft_review.retained_event FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION kits_autobid_schedule_private.test_disconnect(uuid,uuid) RENAME TO test_disconnect_without_live;
-- Trusted caller verifies identity. Existing disconnect RPC remains inside the
-- same transaction; lock order starts with live gate, global, owner, rows.
CREATE FUNCTION kits_autobid_schedule_private.test_disconnect(p_owner uuid,p_connection uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE st record;
BEGIN
 PERFORM 1 FROM autobid_live_draft_review.gate WHERE id FOR SHARE;
 IF NOT kits_autobid_schedule_private.test_disconnect_without_live(p_owner,p_connection) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM autobid_live_draft_review.state x JOIN kits_autobid_schedule_private.scope s ON s.id=x.scope_id WHERE s.owner_id=p_owner AND s.connection_id=p_connection AND (x.owner_id<>p_owner OR x.connection_id<>p_connection)) THEN RAISE EXCEPTION 'ambiguous_live_consent_binding'; END IF;
 FOR st IN UPDATE autobid_live_draft_review.state SET active=false,generation=generation+1,changed_at=clock_timestamp() WHERE owner_id=p_owner AND connection_id=p_connection RETURNING scope_id,generation LOOP
  INSERT INTO autobid_live_draft_review.lifecycle_event VALUES(gen_random_uuid(),st.scope_id,p_owner,'disconnect',st.generation,clock_timestamp());
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_disconnect(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION kits_autobid_schedule_private.test_withdraw(uuid,uuid[]) RENAME TO test_withdraw_without_live;
CREATE FUNCTION kits_autobid_schedule_private.test_withdraw(p_owner uuid,p_operators uuid[]) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM autobid_live_draft_review.gate WHERE id FOR SHARE;
 RETURN kits_autobid_schedule_private.test_withdraw_without_live(p_owner,p_operators);
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_withdraw(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION autobid_live_draft_review.test_auth_cleanup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE alias_id uuid:=gen_random_uuid();
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended(OLD.id::text,0)) THEN RAISE EXCEPTION 'live_consent_busy' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 IF EXISTS(SELECT 1 FROM autobid_live_draft_review.state x LEFT JOIN kits_autobid_schedule_private.scope s ON s.id=x.scope_id WHERE (x.owner_id=OLD.id AND (s.id IS NULL OR s.owner_id<>OLD.id)) OR (s.owner_id=OLD.id AND x.owner_id<>OLD.id)) OR EXISTS(SELECT 1 FROM autobid_live_draft_review.event x LEFT JOIN kits_autobid_schedule_private.scope s ON s.id=x.scope_id WHERE (x.owner_id=OLD.id AND (s.id IS NULL OR s.owner_id<>OLD.id)) OR (s.owner_id=OLD.id AND x.owner_id<>OLD.id)) THEN RAISE EXCEPTION 'ambiguous_live_consent_reference'; END IF;
 INSERT INTO autobid_live_draft_review.retained_event SELECT gen_random_uuid(),alias_id,e.action,e.policy_version,e.policy_hash,e.requested_revision,CASE WHEN e.terms IS NULL THEN NULL ELSE jsonb_build_object('minBid',e.terms->'minBid','maxBid',e.terms->'maxBid','maxChange',e.terms->'maxChange','windows',e.terms->'windows') END,e.generation,e.created_at FROM autobid_live_draft_review.event e WHERE e.owner_id=OLD.id;
 INSERT INTO autobid_live_draft_review.retained_event SELECT gen_random_uuid(),alias_id,e.action,NULL,NULL,NULL,NULL,e.generation,e.created_at FROM autobid_live_draft_review.lifecycle_event e WHERE e.owner_id=OLD.id;
 DELETE FROM autobid_live_draft_review.event WHERE owner_id=OLD.id;
 DELETE FROM autobid_live_draft_review.lifecycle_event WHERE owner_id=OLD.id;
 DELETE FROM autobid_live_draft_review.state WHERE owner_id=OLD.id;
 DELETE FROM autobid_live_draft_review.terms WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION autobid_live_draft_review.test_auth_cleanup() FROM PUBLIC,anon,authenticated,service_role;
-- Runs before the existing synthetic mock cleanup trigger alphabetically.
CREATE TRIGGER a_test_live_consent_cleanup BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION autobid_live_draft_review.test_auth_cleanup();
