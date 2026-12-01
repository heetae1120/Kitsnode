-- Isolated review candidate. This synthetic policy is not approved for users.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
ALTER TABLE kits_autobid_schedule_private.test_consent ADD COLUMN owner_id uuid, ADD COLUMN connection_id uuid, ADD COLUMN connection_revision bigint, ADD COLUMN campaign_id text, ADD COLUMN group_id text, ADD COLUMN product_id text, ADD COLUMN policy_version text, ADD COLUMN policy_digest text;
CREATE TABLE kits_autobid_schedule_private.test_consent_events(operation_id uuid PRIMARY KEY, scope_id uuid NOT NULL, owner_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('accept','revoke')), expected_revision bigint, policy_version text NOT NULL, policy_digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE kits_autobid_schedule_private.test_consent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.test_consent_events FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION kits_autobid_schedule_private.mock_window(p_scope uuid,p_revision bigint,p_tick bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE w jsonb; permitted boolean;
BEGIN
 w:=kits_autobid_schedule_private.mock_window_without_consent(p_scope,p_revision,p_tick); IF w IS NULL THEN RETURN NULL; END IF;
 SELECT c.allowed AND c.owner_id=s.owner_id AND c.connection_id=s.connection_id AND c.connection_revision=s.connection_revision AND c.campaign_id=s.campaign_id AND c.group_id=s.group_id AND c.product_id=s.product_id AND c.policy_version='synthetic-shadow-v1' AND c.policy_digest='f09717530b4aad7492bfd24c131adc75019ca5ccd908ed3059795c45d484e170'
 INTO permitted FROM kits_autobid_schedule_private.test_consent c JOIN kits_autobid_schedule_private.scope s ON s.id=c.scope_id WHERE c.scope_id=p_scope FOR SHARE OF c;
 IF permitted IS DISTINCT FROM true THEN RETURN NULL; END IF;
 RETURN w;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.mock_window(uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
-- Server-only: trusted middleware verifies the token, then DB rechecks the
-- session and locked ownership. The test policy cannot authorize actual bids.
CREATE FUNCTION public.autobid_test_member_consent(p_user uuid,p_session uuid,p_scope uuid,p_action text,p_operation uuid,p_revision bigint,p_version text,p_digest text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; prior kits_autobid_schedule_private.test_consent_events%rowtype; current_allowed boolean;
BEGIN
 IF p_user IS NULL OR p_session IS NULL OR p_scope IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('accept','revoke') OR (p_action='accept' AND (p_revision IS NULL OR p_revision<0)) OR (p_action='revoke' AND p_revision IS NOT NULL) OR p_version IS DISTINCT FROM 'synthetic-shadow-v1' OR p_digest IS DISTINCT FROM 'f09717530b4aad7492bfd24c131adc75019ca5ccd908ed3059795c45d484e170' THEN RETURN NULL; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_user) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_user AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_user) AND user_id=p_user FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=p_user FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO prior FROM kits_autobid_schedule_private.test_consent_events WHERE operation_id=p_operation;
 IF FOUND THEN
  IF prior.owner_id<>p_user OR prior.scope_id<>p_scope OR prior.action<>p_action OR prior.expected_revision IS DISTINCT FROM p_revision OR prior.policy_version<>p_version OR prior.policy_digest<>p_digest THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','replayed',true);
 END IF;
 IF p_action='accept' AND (p_revision<>s.revision OR NOT s.active OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision) THEN RETURN NULL; END IF;
 INSERT INTO kits_autobid_schedule_private.test_consent(scope_id,allowed,owner_id,connection_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_digest)
 VALUES(s.id,p_action='accept',s.owner_id,s.connection_id,s.connection_revision,s.campaign_id,s.group_id,s.product_id,p_version,p_digest)
 ON CONFLICT(scope_id) DO UPDATE SET allowed=excluded.allowed,owner_id=excluded.owner_id,connection_id=excluded.connection_id,connection_revision=excluded.connection_revision,campaign_id=excluded.campaign_id,group_id=excluded.group_id,product_id=excluded.product_id,policy_version=excluded.policy_version,policy_digest=excluded.policy_digest;
 UPDATE kits_autobid_schedule_private.scope SET revision=revision+1 WHERE id=p_scope;
 INSERT INTO kits_autobid_schedule_private.test_consent_events VALUES(p_operation,p_scope,p_user,p_action,p_revision,p_version,p_digest,clock_timestamp());
 RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.autobid_test_member_consent(uuid,uuid,uuid,text,uuid,bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autobid_test_member_consent(uuid,uuid,uuid,text,uuid,bigint,text,text) TO service_role;
