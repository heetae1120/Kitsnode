-- Mock only: no provider writer, scheduler, or network access.
-- Do not insert member/product configuration in a migration.
BEGIN;
CREATE TABLE kits_autobid_schedule_private.mock_control_operation (
 id uuid PRIMARY KEY, actor_id uuid NOT NULL, enabled boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kits_autobid_schedule_private.mock_control_operation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.mock_control_operation FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.kits_formal_mock_control(p_actor uuid,p_session uuid,p_operators uuid[],p_enabled boolean,p_operation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing kits_autobid_schedule_private.mock_control_operation%rowtype;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_enabled IS NULL OR p_operation IS NULL THEN RETURN false; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 -- Match the worker's global -> member order. Do not wait on the connection.
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO existing FROM kits_autobid_schedule_private.mock_control_operation WHERE id=p_operation;
 IF FOUND THEN RETURN existing.actor_id=p_actor AND existing.enabled=p_enabled; END IF;
 -- The observation gate is required for a tick. This is not an email sender.
 UPDATE kits_autobid_schedule_private.mock_observation_config SET enabled=true WHERE id;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE kits_autobid_schedule_private.mock_control SET enabled=p_enabled,generation=generation+1 WHERE id;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO kits_autobid_schedule_private.mock_control_operation(id,actor_id,enabled) VALUES(p_operation,p_actor,p_enabled);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_control(uuid,uuid,uuid[],boolean,uuid) TO service_role;

CREATE FUNCTION public.kits_formal_mock_admin_status(p_actor uuid,p_session uuid,p_operators uuid[],p_stale_after_seconds integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE is_enabled boolean; h jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_stale_after_seconds IS NULL OR p_stale_after_seconds NOT BETWEEN 60 AND 86400 THEN RETURN NULL; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 SELECT enabled INTO is_enabled FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 h:=public.kits_formal_mock_health(p_stale_after_seconds);
 RETURN jsonb_build_object('control',CASE WHEN is_enabled THEN 'enabled' ELSE 'stopped' END,'health',h);
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_admin_status(uuid,uuid,uuid[],integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_admin_status(uuid,uuid,uuid[],integer) TO service_role;
COMMIT;
