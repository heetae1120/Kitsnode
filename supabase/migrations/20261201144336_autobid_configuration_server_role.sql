-- Configuration-only server boundary. Local/explicit deployment only: this
-- creates no login, password, membership, connection, approval or scheduler.
CREATE ROLE kitsnode_autobid_config_server NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA kitsnode_autobid_admin,kitsnode_autobid_execution TO kitsnode_autobid_config_server;

-- Auth and protected registry remain private to their existing owners. These
-- helpers expose health/authority only and keep original row/advisory ordering.
CREATE FUNCTION kitsnode_autobid_admin.subject_health(p_subject uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=p_subject AND aud='authenticated' AND deleted_at IS NULL
  AND is_anonymous IS NOT TRUE AND (banned_until IS NULL OR banned_until<=clock_timestamp()))
$$;
CREATE FUNCTION kitsnode_autobid_admin.lock_subject(p_subject uuid) RETURNS TABLE(present boolean,healthy boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE u record;
BEGIN
 SELECT aud,deleted_at,is_anonymous,banned_until INTO u FROM auth.users WHERE id=p_subject FOR SHARE;
 IF NOT FOUND THEN RETURN QUERY SELECT false,false; RETURN; END IF;
 RETURN QUERY SELECT true,coalesce(u.aud='authenticated' AND u.deleted_at IS NULL
  AND u.is_anonymous IS NOT TRUE AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()),false);
END $$;
CREATE FUNCTION kitsnode_autobid_admin.session_active(p_subject uuid,p_session uuid,p_expires_ms bigint DEFAULT NULL) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM auth.sessions WHERE id=p_session AND user_id=p_subject
  AND (not_after IS NULL OR not_after>clock_timestamp())
  AND (p_expires_ms IS NULL OR p_expires_ms>extract(epoch FROM clock_timestamp())*1000))
$$;
CREATE FUNCTION kitsnode_autobid_admin.lock_session(p_subject uuid,p_session uuid,p_expires_ms bigint DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE found_session uuid;
BEGIN
 SELECT id INTO found_session FROM auth.sessions WHERE id=p_session AND user_id=p_subject
  AND (not_after IS NULL OR not_after>clock_timestamp())
  AND (p_expires_ms IS NULL OR p_expires_ms>extract(epoch FROM clock_timestamp())*1000) FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Waiting for a row lock can cross either not_after or token expiry.
 RETURN kitsnode_autobid_admin.session_active(p_subject,p_session,p_expires_ms);
END $$;
CREATE FUNCTION kitsnode_autobid_admin.registry_snapshot() RETURNS TABLE(ready boolean,version bigint,ids uuid[])
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(s.ready,false),coalesce(s.version,0),
  coalesce((SELECT array_agg(subject_id ORDER BY subject_id) FROM kitsnode_member_private.protected_admin_subjects),ARRAY[]::uuid[])
 FROM (SELECT true AS singleton) x LEFT JOIN kitsnode_member_private.protected_admin_registry_state s USING(singleton)
$$;
CREATE FUNCTION kitsnode_autobid_admin.lock_registry() RETURNS TABLE(ready boolean,version bigint,ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE s record; subjects uuid[];
BEGIN
 SELECT r.ready,r.version INTO s FROM kitsnode_member_private.protected_admin_registry_state r WHERE singleton FOR SHARE;
 IF NOT FOUND THEN RETURN QUERY SELECT false,0::bigint,ARRAY[]::uuid[]; RETURN; END IF;
 PERFORM subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id FOR SHARE;
 SELECT coalesce(array_agg(subject_id ORDER BY subject_id),ARRAY[]::uuid[]) INTO subjects FROM kitsnode_member_private.protected_admin_subjects;
 RETURN QUERY SELECT s.ready,s.version,subjects;
END $$;
CREATE FUNCTION kitsnode_autobid_admin.lifecycle_blocked(p_subject uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject)
  OR EXISTS(SELECT 1 FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=p_subject)
$$;
CREATE FUNCTION kitsnode_autobid_admin.lock_lifecycle(p_subject uuid) RETURNS TABLE(legacy_blocked boolean,current_blocked boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE legacy uuid; current_subject uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 SELECT subject_id INTO legacy FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject FOR SHARE;
 SELECT subject_id INTO current_subject FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=p_subject FOR SHARE;
 RETURN QUERY SELECT legacy IS NOT NULL,current_subject IS NOT NULL;
END $$;
CREATE FUNCTION kitsnode_autobid_admin.lock_connection(p_connection uuid) RETURNS SETOF kitsnode_autobid_admin.connections
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
 SELECT * FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR UPDATE
$$;
CREATE FUNCTION kitsnode_autobid_admin.disconnect_connection(p_connection uuid,p_expected_revision bigint)
RETURNS TABLE(ok boolean,revision bigint,lifecycle text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='15s' AS $$
DECLARE c kitsnode_autobid_admin.connections%rowtype; lifecycle_status text;
BEGIN
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT false,NULL::bigint,NULL::text; RETURN; END IF;
 IF c.revision<>p_expected_revision OR p_expected_revision IS NULL OR p_expected_revision>=9007199254740991 THEN
  RETURN QUERY SELECT false,c.revision,NULL::text; RETURN;
 END IF;
 UPDATE kitsnode_autobid_admin.connections SET active=false,read_allowed=false,configure_allowed=false,write_allowed=false,
  revision=c.revision+1,connection_generation=gen_random_uuid(),delegation_generation=gen_random_uuid(),updated_at=clock_timestamp() WHERE id=p_connection;
 lifecycle_status:=kitsnode_autobid_admin.retain_connection(p_connection,'disconnect');
 RETURN QUERY SELECT true,c.revision+1,lifecycle_status;
END $$;

-- Fixed role policy names/commands are inspected by readiness. These tables
-- contain trusted server configuration, never authority derived from JWT input.
GRANT SELECT ON kitsnode_autobid_admin.connections TO kitsnode_autobid_config_server;
CREATE POLICY config_server_select ON kitsnode_autobid_admin.connections FOR SELECT TO kitsnode_autobid_config_server USING(true);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['product_targets','preferences','product_drafts','request_limits'] LOOP
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON kitsnode_autobid_admin.%I TO kitsnode_autobid_config_server',t);
  EXECUTE format('CREATE POLICY config_server_select ON kitsnode_autobid_admin.%I FOR SELECT TO kitsnode_autobid_config_server USING(true)',t);
  EXECUTE format('CREATE POLICY config_server_insert ON kitsnode_autobid_admin.%I FOR INSERT TO kitsnode_autobid_config_server WITH CHECK(true)',t);
  EXECUTE format('CREATE POLICY config_server_update ON kitsnode_autobid_admin.%I FOR UPDATE TO kitsnode_autobid_config_server USING(true) WITH CHECK(true)',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT ON kitsnode_autobid_admin.operations TO kitsnode_autobid_config_server;
CREATE POLICY config_server_select ON kitsnode_autobid_admin.operations FOR SELECT TO kitsnode_autobid_config_server USING(true);
CREATE POLICY config_server_insert ON kitsnode_autobid_admin.operations FOR INSERT TO kitsnode_autobid_config_server WITH CHECK(true);
GRANT SELECT ON kitsnode_autobid_execution.gate TO kitsnode_autobid_config_server;
CREATE POLICY config_server_select ON kitsnode_autobid_execution.gate FOR SELECT TO kitsnode_autobid_config_server USING(true);

-- Default PUBLIC EXECUTE is explicitly removed from every new helper. Existing
-- retention/withdrawal/purge functions remain inaccessible to this group.
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.subject_health(uuid),kitsnode_autobid_admin.lock_subject(uuid),
 kitsnode_autobid_admin.session_active(uuid,uuid,bigint),kitsnode_autobid_admin.lock_session(uuid,uuid,bigint),
 kitsnode_autobid_admin.registry_snapshot(),kitsnode_autobid_admin.lock_registry(),
 kitsnode_autobid_admin.lifecycle_blocked(uuid),kitsnode_autobid_admin.lock_lifecycle(uuid),
 kitsnode_autobid_admin.lock_connection(uuid),kitsnode_autobid_admin.disconnect_connection(uuid,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.subject_health(uuid),kitsnode_autobid_admin.lock_subject(uuid),
 kitsnode_autobid_admin.session_active(uuid,uuid,bigint),kitsnode_autobid_admin.lock_session(uuid,uuid,bigint),
 kitsnode_autobid_admin.registry_snapshot(),kitsnode_autobid_admin.lock_registry(),
 kitsnode_autobid_admin.lifecycle_blocked(uuid),kitsnode_autobid_admin.lock_lifecycle(uuid),
 kitsnode_autobid_admin.lock_connection(uuid),kitsnode_autobid_admin.disconnect_connection(uuid,bigint),
 kitsnode_autobid_admin.valid_preferences(jsonb),kitsnode_autobid_admin.valid_settings(jsonb),kitsnode_autobid_admin.valid_windows(jsonb,integer,integer)
 TO kitsnode_autobid_config_server;
