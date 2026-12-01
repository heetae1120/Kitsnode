-- Isolated review candidate; not a deployable migration or real consent source.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_advertiser_account_review;
REVOKE ALL ON SCHEMA kits_advertiser_account_review FROM PUBLIC,anon,authenticated,service_role;
-- Neither an ad connection nor invitation consent proves live autobid delegation.
-- Until a real source has been agreed and implemented, no list is returned.
CREATE FUNCTION kits_advertiser_account_review.delegation_provider_ready() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
-- A future verified guard must lock active consent bound to owner, connection,
-- revision in this transaction. TRUE=verified, FALSE=not delegated, NULL=unknown
-- or lock/error; unknown must fail the whole page, never silently omit an item.
CREATE FUNCTION kits_advertiser_account_review.delegation_state(p_connection uuid,p_owner uuid,p_revision bigint) RETURNS boolean LANGUAGE sql AS $$ SELECT NULL::boolean $$;
REVOKE ALL ON FUNCTION kits_advertiser_account_review.delegation_provider_ready(),kits_advertiser_account_review.delegation_state(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_advertiser_account_review.actor_ready(p_actor uuid,p_session uuid,p_operators uuid[]) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_actor IS NULL OR p_session IS NULL THEN RETURN false; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 IF NOT pg_try_advisory_xact_lock(hashtextextended(p_actor::text,0)) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_actor) THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users WHERE id=p_actor AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT; RETURN FOUND;
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_account_review.actor_ready(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_advertiser_accounts_list_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_cursor uuid,p_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='50ms' AS $$
DECLARE item record; current_row kitsnode_ads_private.connections%rowtype; result jsonb:='[]'::jsonb; last_scanned uuid; seen integer:=0; has_more boolean:=false; delegated boolean; masked text;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>50 OR NOT coalesce(kits_advertiser_account_review.delegation_provider_ready(),false) OR NOT kits_advertiser_account_review.actor_ready(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 FOR item IN SELECT id,user_id,revision FROM kitsnode_ads_private.connections WHERE status='read_connected' AND (p_cursor IS NULL OR id>p_cursor) ORDER BY id LIMIT p_limit+1 LOOP
  IF seen=p_limit THEN has_more:=true;EXIT; END IF;
  seen:=seen+1;last_scanned:=item.id;
  IF NOT pg_try_advisory_xact_lock(hashtextextended(item.user_id::text,0)) THEN RETURN jsonb_build_object('ok',false); END IF;
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=item.user_id) THEN CONTINUE; END IF;
  PERFORM 1 FROM auth.users WHERE id=item.user_id AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT; IF NOT FOUND THEN CONTINUE; END IF;
  SELECT * INTO current_row FROM kitsnode_ads_private.connections WHERE id=item.id AND user_id=item.user_id AND revision=item.revision AND status='read_connected' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
  delegated:=kits_advertiser_account_review.delegation_state(item.id,item.user_id,item.revision);
  IF delegated IS NULL THEN RETURN jsonb_build_object('ok',false); END IF;
  IF delegated THEN
   -- Do not expose short full account IDs, customer IDs, owner IDs or keys.
   masked:=CASE WHEN length(current_row.ad_account_id)>4 THEN right(current_row.ad_account_id,4) ELSE NULL END;
   result:=result||jsonb_build_array(jsonb_build_object('connectionId',item.id,'accountSuffix',masked));
  END IF;
 END LOOP;
 -- Time may pass while scanning; active session and registry must still hold.
 IF NOT kits_advertiser_account_review.actor_ready(p_actor,p_session,p_operators) THEN RETURN jsonb_build_object('ok',false); END IF;
 RETURN jsonb_build_object('ok',true,'items',result,'nextCursor',CASE WHEN has_more THEN last_scanned ELSE NULL END);
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN jsonb_build_object('ok',false);
END $$;
-- No executable service grant until delegation source and ACL are reviewed.
REVOKE ALL ON FUNCTION public.kits_advertiser_accounts_list_candidate(uuid,uuid,uuid[],uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
