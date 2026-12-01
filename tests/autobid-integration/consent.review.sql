-- Disposable fixture only: models consent for shadow calculations, not live bidding.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_autobid_schedule_private.test_consent(scope_id uuid PRIMARY KEY REFERENCES kits_autobid_schedule_private.scope(id), allowed boolean NOT NULL DEFAULT false);
ALTER TABLE kits_autobid_schedule_private.test_consent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.test_consent FROM PUBLIC, anon, authenticated, service_role;
ALTER FUNCTION kits_autobid_schedule_private.mock_window(uuid,bigint,bigint) RENAME TO mock_window_without_consent;
CREATE FUNCTION kits_autobid_schedule_private.mock_window(p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; permitted boolean;
BEGIN
 w:=kits_autobid_schedule_private.mock_window_without_consent(p_scope,p_revision,p_tick);
 IF w IS NULL THEN RETURN NULL; END IF;
 SELECT allowed INTO permitted FROM kits_autobid_schedule_private.test_consent WHERE scope_id=p_scope FOR SHARE;
 IF permitted IS DISTINCT FROM true THEN RETURN NULL; END IF;
 RETURN w;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.mock_window(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
-- Test-only owner operation. Revision invalidates in-flight claims even if the
-- owner reconsents. All rows are locked in the same order as the worker.
CREATE FUNCTION kits_autobid_schedule_private.test_set_consent(p_owner uuid,p_scope uuid,p_allowed boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s kits_autobid_schedule_private.scope%rowtype;
BEGIN
 IF p_owner IS NULL OR p_scope IS NULL OR p_allowed IS NULL THEN RETURN false; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 PERFORM 1 FROM auth.users WHERE id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_owner) AND user_id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 UPDATE kits_autobid_schedule_private.test_consent SET allowed=p_allowed WHERE scope_id=p_scope AND allowed IS DISTINCT FROM p_allowed;
 IF FOUND THEN UPDATE kits_autobid_schedule_private.scope SET revision=revision+1 WHERE id=p_scope; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_set_consent(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
