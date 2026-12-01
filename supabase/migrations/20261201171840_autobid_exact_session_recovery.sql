-- Exact-session absence proof for the local, lease-holding recovery utility.
-- Expiry/not_after is deliberately insufficient: the exact row must be absent.
-- No Auth/session mutation and no public HTTP or Data API recovery endpoint.
CREATE FUNCTION kitsnode_autobid_admin.recovery_session_absent(p_subject uuid,p_session uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_subject IS NOT NULL AND p_session IS NOT NULL
  AND EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=p_subject)
  AND NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session)
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.recovery_session_absent(uuid,uuid) TO kitsnode_autobid_config_server;
