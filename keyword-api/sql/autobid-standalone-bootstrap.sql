-- EXPLICIT NEW-PROJECT PROVISIONING PREREQUISITE, not a history migration.
-- Execute with the selected five automatic-bidding migrations in ONE reviewed
-- transaction. Never use against the existing Kitsnode website project.
-- Creates no login/password/membership and keeps administrator readiness OFF.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname IN(
  'kitsnode_member_private','kitsnode_ads_private','kitsnode_autobid_admin','kitsnode_autobid_execution')
  OR nspname LIKE 'kits_autobid_%')
 OR to_regprocedure('public.kits_customer_withdraw_direct(uuid,uuid[])') IS NOT NULL
 OR to_regprocedure('public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])') IS NOT NULL
 OR to_regprocedure('public.kits_member_deletion_step(text,uuid,uuid)') IS NOT NULL THEN
  RAISE EXCEPTION 'standalone_new_project_required';
 END IF;
 IF to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='anon')
 OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='authenticated')
 OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role') THEN
  RAISE EXCEPTION 'standalone_auth_prerequisites_required';
 END IF;
END $$;

CREATE SCHEMA kitsnode_member_private;
REVOKE ALL ON SCHEMA kitsnode_member_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kitsnode_member_private.deployment_profile (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 profile text NOT NULL CHECK(profile='standalone_v1'),
 source_manifest jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(source_manifest)='object')
);
INSERT INTO kitsnode_member_private.deployment_profile(singleton,profile) VALUES(true,'standalone_v1');
CREATE TABLE kitsnode_member_private.protected_admin_registry_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 ready boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 0 CHECK(version>=0)
);
INSERT INTO kitsnode_member_private.protected_admin_registry_state(singleton) VALUES(true);
CREATE TABLE kitsnode_member_private.protected_admin_subjects (
 subject_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE kitsnode_member_private.deletion_access_blocks (
 subject_id uuid PRIMARY KEY,
 request_id uuid NOT NULL
);
ALTER TABLE kitsnode_member_private.deployment_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_member_private.protected_admin_registry_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_member_private.protected_admin_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_member_private.deletion_access_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_member_private FROM PUBLIC,anon,authenticated,service_role;

-- Real standalone predecessor. Migration 20261201130302 wraps and renames it
-- before calling it; no legacy website cleanup/deletion-step stubs are needed.
CREATE FUNCTION public.kits_customer_withdraw_direct(p_subject uuid,p_operator_ids uuid[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='30s' AS $$
DECLARE registry_ready boolean; metadata jsonb; fk record; referenced boolean; id_attribute smallint;
BEGIN
 IF p_subject IS NULL OR p_operator_ids IS NULL OR cardinality(p_operator_ids)=0
 OR array_ndims(p_operator_ids)<>1 OR array_position(p_operator_ids,NULL) IS NOT NULL
 OR (SELECT count(*) FROM unnest(p_operator_ids))<>(SELECT count(DISTINCT x) FROM unnest(p_operator_ids) x) THEN
  RETURN 'configuration_unavailable';
 END IF;
 SELECT ready INTO registry_ready FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE;
 PERFORM subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id FOR SHARE;
 IF p_subject=ANY(p_operator_ids) OR EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=p_subject) THEN RETURN 'admin_protected'; END IF;
 SELECT raw_app_meta_data INTO metadata FROM auth.users WHERE id=p_subject FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_found'; END IF;
 IF metadata->>'role'='admin' OR metadata->'admin'='true'::jsonb
 OR (jsonb_typeof(metadata->'roles')='array' AND metadata->'roles' @> '["admin"]'::jsonb) THEN RETURN 'admin_protected'; END IF;
 IF registry_ready IS DISTINCT FROM true
 OR EXISTS(SELECT unnest(p_operator_ids) EXCEPT SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects)
 OR EXISTS(SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects EXCEPT SELECT unnest(p_operator_ids)) THEN
  RETURN 'configuration_unavailable';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 -- Preserve unrelated application rows even when their FK has ON DELETE
 -- CASCADE. Only Auth's own internal dependencies may cascade with the user.
 SELECT attnum INTO id_attribute FROM pg_catalog.pg_attribute WHERE attrelid='auth.users'::regclass AND attname='id' AND NOT attisdropped;
 FOR fk IN SELECT n.nspname,c.relname,k.conkey,k.confkey,a.attname
  FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
  WHERE k.contype='f' AND k.confrelid='auth.users'::regclass AND n.nspname<>'auth' LOOP
  IF cardinality(fk.conkey)<>1 OR cardinality(fk.confkey)<>1 OR fk.confkey[1]<>id_attribute THEN RETURN 'protected_reference'; END IF;
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE %I=$1)',fk.nspname,fk.relname,fk.attname) INTO referenced USING p_subject;
  IF referenced THEN RETURN 'protected_reference'; END IF;
 END LOOP;
 BEGIN
  DELETE FROM auth.sessions WHERE user_id=p_subject;
  DELETE FROM auth.users WHERE id=p_subject;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  DELETE FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject;
  RETURN 'complete';
 EXCEPTION WHEN foreign_key_violation THEN RETURN 'protected_reference';
 END;
END $$;
REVOKE ALL ON FUNCTION public.kits_customer_withdraw_direct(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
