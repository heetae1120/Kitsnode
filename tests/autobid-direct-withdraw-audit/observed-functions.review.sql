-- Production definitions observed read-only; disposable synthetic tests only.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE OR REPLACE FUNCTION kitsnode_member_private.cleanup_customer_ads_direct(p_subject uuid, p_request uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF p_subject IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 IF NOT EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject AND request_id=p_request) THEN RETURN 'not_blocked'; END IF;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE user_id=p_subject FOR UPDATE;
 IF EXISTS(SELECT 1 FROM kitsnode_ads_private.connections WHERE approved_by=p_subject AND user_id<>p_subject)
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.ownership_evidence e JOIN kitsnode_ads_private.connections c ON c.id=e.connection_id WHERE ((e.recorded_by=p_subject OR e.revoked_by=p_subject OR e.user_id=p_subject) AND c.user_id<>p_subject) OR (c.user_id=p_subject AND e.user_id IS NOT NULL AND e.user_id<>p_subject))
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.attempts a JOIN kitsnode_ads_private.rules r ON r.id=a.rule_id JOIN kitsnode_ads_private.connections c ON c.id=r.connection_id WHERE (c.user_id=p_subject AND a.owner_id<>p_subject) OR (c.user_id<>p_subject AND a.owner_id=p_subject))
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.shadow_schedule_claims a JOIN kitsnode_ads_private.connections ac ON ac.id=a.connection_id JOIN kitsnode_ads_private.shopping_shadow_rules r ON r.id=a.rule_id JOIN kitsnode_ads_private.connections rc ON rc.id=r.connection_id WHERE ac.id<>rc.id AND (ac.user_id=p_subject OR rc.user_id=p_subject))
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.shadow_schedule_claims a JOIN kitsnode_ads_private.connections ac ON ac.id=a.connection_id JOIN kitsnode_ads_private.shopping_shadow_history h ON h.id=a.entry_id JOIN kitsnode_ads_private.shopping_shadow_rules r ON r.id=h.rule_id JOIN kitsnode_ads_private.connections rc ON rc.id=r.connection_id WHERE ac.id<>rc.id AND (ac.user_id=p_subject OR rc.user_id=p_subject)) THEN RETURN 'shared_reference'; END IF;
 IF kitsnode_member_private.cleanup_formal_withdrawal_ads(p_subject,p_request)<>'cleaned' THEN RETURN 'shared_reference'; END IF;
 DELETE FROM kitsnode_ads_private.attempt_events WHERE attempt_id IN (SELECT a.id FROM kitsnode_ads_private.attempts a JOIN kitsnode_ads_private.rules r ON r.id=a.rule_id JOIN kitsnode_ads_private.connections c ON c.id=r.connection_id WHERE c.user_id=p_subject);
 DELETE FROM kitsnode_ads_private.attempts WHERE rule_id IN (SELECT r.id FROM kitsnode_ads_private.rules r JOIN kitsnode_ads_private.connections c ON c.id=r.connection_id WHERE c.user_id=p_subject);
 DELETE FROM kitsnode_ads_private.shadow_schedule_claims WHERE connection_id IN (SELECT id FROM kitsnode_ads_private.connections WHERE user_id=p_subject);
 DELETE FROM kitsnode_ads_private.shopping_shadow_history WHERE rule_id IN (SELECT r.id FROM kitsnode_ads_private.shopping_shadow_rules r JOIN kitsnode_ads_private.connections c ON c.id=r.connection_id WHERE c.user_id=p_subject);
 DELETE FROM kitsnode_ads_private.shopping_shadow_rules WHERE connection_id IN (SELECT id FROM kitsnode_ads_private.connections WHERE user_id=p_subject);
 DELETE FROM kitsnode_ads_private.master_report_cooldowns WHERE connection_id IN (SELECT id FROM kitsnode_ads_private.connections WHERE user_id=p_subject);
 DELETE FROM kitsnode_ads_private.ownership_evidence WHERE connection_id IN (SELECT id FROM kitsnode_ads_private.connections WHERE user_id=p_subject);
 DELETE FROM kitsnode_ads_private.rules WHERE connection_id IN (SELECT id FROM kitsnode_ads_private.connections WHERE user_id=p_subject);
 DELETE FROM kitsnode_ads_private.connections WHERE user_id=p_subject;
 DELETE FROM kitsnode_ads_private.request_limits WHERE user_id=p_subject;
 RETURN 'cleaned';
END $function$
;
CREATE OR REPLACE FUNCTION kitsnode_member_private.cleanup_formal_withdrawal_ads(p_subject uuid, p_request uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE own_scopes uuid[];
BEGIN
 IF p_subject IS NULL OR p_request IS NULL THEN RETURN 'not_blocked'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 IF NOT EXISTS(SELECT FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject AND request_id=p_request) THEN RETURN 'not_blocked'; END IF;
 -- Lock exactly this owner's scopes (the scheduler takes the same owner lock).
 SELECT array_agg(id) INTO own_scopes FROM (
    SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=p_subject ORDER BY id FOR UPDATE
 ) owned;
 -- Stop a mismatched relationship rather than touching the other owner's schedules.
 IF EXISTS (
  SELECT FROM kits_autobid_schedule_private.scope s JOIN kitsnode_ads_private.connections c ON c.id=s.connection_id
  WHERE (s.owner_id=p_subject AND c.user_id IS DISTINCT FROM p_subject)
     OR (c.user_id=p_subject AND s.owner_id IS DISTINCT FROM p_subject)
 ) THEN RETURN 'shared_reference'; END IF;
 IF own_scopes IS NULL THEN RETURN 'cleaned'; END IF;
 -- Do not retroactively modify a historical orphan by way of an old retry.
 IF NOT EXISTS(SELECT FROM auth.users WHERE id=p_subject) THEN RETURN 'legacy_review_required'; END IF;
 DELETE FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=ANY(own_scopes);
 DELETE FROM kits_autobid_schedule_private.assignment WHERE scope_id=ANY(own_scopes);
 DELETE FROM kits_autobid_schedule_private.audit WHERE scope_id=ANY(own_scopes);
 DELETE FROM kits_autobid_schedule_private.scope WHERE id=ANY(own_scopes) AND owner_id=p_subject;
 RETURN 'cleaned';
END $function$
;
CREATE OR REPLACE FUNCTION public.kits_customer_withdraw_direct(p_subject uuid, p_operator_ids uuid[])
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
END $function$
;
CREATE OR REPLACE FUNCTION public.kits_member_deletion_step(p_step text, p_subject uuid, p_request uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r uuid;
BEGIN
 IF p_subject IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
 IF p_step='reserve' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
  INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES(p_subject,p_request) ON CONFLICT(subject_id) DO NOTHING;
  SELECT request_id INTO r FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject;
  IF r IS DISTINCT FROM p_request THEN RETURN 'conflict'; END IF;
  RETURN 'reserved';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject AND request_id=p_request) THEN RETURN 'not_reserved'; END IF;
 CASE p_step
  WHEN 'stop_ads' THEN RETURN kitsnode_member_private.stop_member_ads(p_subject,p_request);
  WHEN 'cleanup_ads' THEN RETURN kitsnode_member_private.cleanup_member_ads(p_subject,p_request);
  WHEN 'cleanup_staff' THEN RETURN kitsnode_member_private.cleanup_member_staff(p_subject,p_request);
  WHEN 'cleanup_sessions' THEN RETURN kitsnode_member_private.cleanup_member_sessions(p_subject,p_request);
  WHEN 'verify' THEN
   IF EXISTS(SELECT 1 FROM auth.users WHERE id=p_subject)
   OR EXISTS(SELECT 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=p_subject)
   OR EXISTS(SELECT 1 FROM public.kitsnode_member_consents WHERE user_id=p_subject)
   OR EXISTS(SELECT 1 FROM kitsnode_ads_private.connections WHERE user_id=p_subject OR approved_by=p_subject)
   OR EXISTS(SELECT 1 FROM kitsnode_ads_test_20261117.connections WHERE user_id=p_subject)
   OR EXISTS(SELECT 1 FROM kitsnode_ads_private.ownership_evidence WHERE user_id=p_subject OR recorded_by=p_subject OR revoked_by=p_subject)
   OR EXISTS(SELECT 1 FROM public.staff_memberships WHERE user_id=p_subject OR registered_by=p_subject OR legacy_user_id=p_subject)
   OR EXISTS(SELECT 1 FROM public.staff_store_grants WHERE user_id=p_subject OR granted_by=p_subject)
   OR EXISTS(SELECT 1 FROM public.staff_jobs WHERE owner_user_id=p_subject)
   OR EXISTS(SELECT 1 FROM public.staff_results WHERE owner_user_id=p_subject)
   OR EXISTS(SELECT 1 FROM kits_ai_private.staff WHERE user_id=p_subject)
   OR EXISTS(SELECT 1 FROM kits_ai_private.tasks WHERE requester_id=p_subject)
   OR EXISTS(SELECT 1 FROM kits_ai_private.task_events WHERE actor_id=p_subject)
   OR EXISTS(SELECT 1 FROM kits_ai_private.unikim_mac_transfer_grants WHERE user_id=p_subject)
   THEN RETURN 'data_remaining'; END IF;
   RETURN 'cleaned';
  ELSE RETURN 'invalid_step';
 END CASE;
END $function$
;