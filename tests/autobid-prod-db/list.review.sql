-- ISOLATED REVIEW ONLY. There is no authoritative live shopping-bid rule in
-- the current schema; NEVER treat the mock timetable as live consent scope.
DO $$ BEGIN
 IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
END $$;
CREATE FUNCTION public.kits_autobid_live_consent_list_candidate(p_user uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_user IS NULL OR p_session IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text,0));
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_user) THEN RETURN NULL; END IF;
 -- Direct withdrawal currently locks the user before its advisory lock. NOWAIT
 -- prevents this reader from forming a deadlock with that legacy order.
 PERFORM 1 FROM auth.users WHERE id=p_user AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_user AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- No consent scopes until a trusted, versioned live-rule source is installed.
 RETURN jsonb_build_object('ok',true,'mode','draft_only','execution','disabled','scopes','[]'::jsonb);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_live_consent_list_candidate(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_live_consent_list_candidate(uuid,uuid) TO service_role;
