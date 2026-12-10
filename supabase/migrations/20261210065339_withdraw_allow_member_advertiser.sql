-- Fail rather than overwrite any unreviewed changes to the live withdrawal routine.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.kits_customer_withdraw_direct(uuid,uuid[])'::regprocedure) NOT IN ('6d62a56b95ecc26aa28ef6c1cc11927f','53bef506aa1bdd69c3339fd0b6b076c2') THEN
   RAISE EXCEPTION 'withdraw_function_changed';
 END IF;
END $$;

-- Only exempt the member-owned profile if deleting its auth user cascades safely.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k
   JOIN pg_catalog.pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
   WHERE k.contype='f' AND k.conrelid='public.kitsnode_advertiser_profiles'::regclass
     AND k.confrelid='auth.users'::regclass AND array_length(k.conkey,1)=1
     AND a.attname='user_id' AND k.confdeltype='c') THEN
   RAISE EXCEPTION 'advertiser_profile_cascade_missing';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.kits_customer_withdraw_direct(
 p_subject uuid, p_operator_ids uuid[]
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE metadata jsonb; result text; fk record; referenced boolean;
BEGIN
 IF p_subject IS NULL OR p_operator_ids IS NULL OR cardinality(p_operator_ids)=0
    OR array_position(p_operator_ids,NULL) IS NOT NULL THEN
   RETURN 'configuration_unavailable';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 SELECT raw_app_meta_data INTO metadata FROM auth.users WHERE id=p_subject FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_found'; END IF;
 IF p_subject=ANY(p_operator_ids) OR metadata->>'role'='admin'
    OR metadata->'admin'='true'::jsonb
    OR (jsonb_typeof(metadata->'roles')='array' AND metadata->'roles' @> '["admin"]'::jsonb)
 THEN RETURN 'admin_protected'; END IF;
 -- Preserve non-member database records regardless of their service name.
 -- The locked auth row prevents new FK references from racing this check.
 IF EXISTS(
  SELECT 1 FROM pg_catalog.pg_constraint k
  JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE k.contype='f' AND k.confrelid='auth.users'::regclass
    AND n.nspname NOT IN ('auth','kitsnode_ads_private')
    AND (array_length(k.conkey,1)<>1 OR k.confkey[1]<>(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid='auth.users'::regclass AND attname='id'))
 ) THEN RETURN 'protected_reference'; END IF;
 FOR fk IN
  SELECT n.nspname,c.relname,a.attname
  FROM pg_catalog.pg_constraint k
  JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.conkey[1]
  WHERE k.contype='f' AND k.confrelid='auth.users'::regclass
    AND array_length(k.conkey,1)=1
    AND n.nspname NOT IN ('auth','kitsnode_ads_private')
    AND NOT (n.nspname='kitsnode_member_private' AND c.relname='pending_email_profiles')
    AND NOT (n.nspname='public' AND c.relname IN ('kitsnode_email_profiles','kitsnode_member_consents'))
    AND NOT (n.nspname='public' AND c.relname='kitsnode_advertiser_profiles' AND a.attname='user_id' AND k.confdeltype='c')
 LOOP
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE %I=$1)',fk.nspname,fk.relname,fk.attname)
   INTO referenced USING p_subject;
  IF referenced THEN RETURN 'protected_reference'; END IF;
 END LOOP;
 result:=public.kits_member_deletion_step('reserve',p_subject,p_subject);
 IF result<>'reserved' THEN RAISE EXCEPTION 'reservation_unavailable'; END IF;
 result:=kitsnode_member_private.cleanup_customer_ads_direct(p_subject,p_subject);
 IF result<>'cleaned' THEN RAISE EXCEPTION 'cleanup_unavailable'; END IF;
 DELETE FROM auth.users WHERE id=p_subject;
 IF FOUND THEN
   DELETE FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject AND request_id=p_subject;
   RETURN 'complete';
 END IF;
 RAISE EXCEPTION 'deletion_unavailable';
END $$;
