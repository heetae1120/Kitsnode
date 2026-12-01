-- Review-only candidate. Do not put this in migrations or run against hosted DB.
-- No production-grade advertiser delegation source exists yet: the private
-- guard below always rejects. A synthetic fixture may replace it in a disposable
-- database, but an operational implementation requires independent review.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_advertiser_request_review;
REVOKE ALL ON SCHEMA kits_advertiser_request_review FROM PUBLIC,anon,authenticated,service_role;
-- ON DELETE RESTRICT intentionally exposes the unresolved withdrawal/retention
-- integration; this candidate must not be deployed until that path is designed.
CREATE TABLE kits_advertiser_request_review.preference(
 connection_id uuid PRIMARY KEY REFERENCES kitsnode_ads_private.connections(id) ON DELETE RESTRICT,
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 preferences jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE kits_advertiser_request_review.operation(
 id uuid PRIMARY KEY, actor_id uuid NOT NULL,session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_ads_private.connections(id) ON DELETE RESTRICT,
 expected_revision bigint NOT NULL,preferences jsonb NOT NULL,saved_revision bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX request_operation_connection_idx ON kits_advertiser_request_review.operation(connection_id);
ALTER TABLE kits_advertiser_request_review.preference ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_advertiser_request_review.operation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_advertiser_request_review FROM PUBLIC,anon,authenticated,service_role;
-- No existing connection/invite consent proves authorization for auto-bidding.
-- This guard NEVER grants; real consent scope and lifecycle remain undecided.
CREATE FUNCTION kits_advertiser_request_review.delegation_guard(p_connection uuid,p_owner uuid,p_connection_revision bigint) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION kits_advertiser_request_review.valid_preferences(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE k text; v jsonb; days jsonb;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes']<>'{}'::jsonb OR NOT(p ?& ARRAY['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes']) THEN RETURN false; END IF;
 days:=p->'days';
 IF jsonb_typeof(days) IS DISTINCT FROM 'array' OR jsonb_array_length(days) NOT BETWEEN 1 AND 7 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(days) x WHERE jsonb_typeof(x)<>'number' OR x::text !~ '^[0-6]$') OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(days) x) THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['startMinute','endMinute'] LOOP
  v:=p->k; IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR v::text !~ '^(0|[1-9][0-9]{0,3})$' THEN RETURN false; END IF;
 END LOOP;
 IF (p->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (p->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (p->>'startMinute')::int >= (p->>'endMinute')::int THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['minBid','maxBid','dailyBudget'] LOOP
  v:=p->k; IF v='null'::jsonb THEN CONTINUE; END IF;
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR v::text !~ '^(0|[1-9][0-9]{0,9})$' THEN RETURN false; END IF;
  IF (p->>k)::bigint>1000000000 THEN RETURN false; END IF;
 END LOOP;
 IF p->'minBid'<>'null'::jsonb AND p->'maxBid'<>'null'::jsonb AND (p->>'minBid')::bigint>(p->>'maxBid')::bigint THEN RETURN false; END IF;
 IF jsonb_typeof(p->'notes') IS DISTINCT FROM 'string' OR length(p->>'notes')>1000 THEN RETURN false; END IF;
 -- JS string.length counts UTF-16 code units; supplementary Unicode scalars
 -- occupy two units even though PostgreSQL length() counts one character.
 IF length(p->>'notes') + (SELECT count(*) FROM generate_series(1,length(p->>'notes')) i WHERE ascii(substr(p->>'notes',i,1))>65535) > 1000 OR (p->>'notes') ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_request_review.valid_preferences(jsonb),kits_advertiser_request_review.delegation_guard(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
-- Lock the genuine registry/session/connection contracts; no per-admin assignment.
-- Identity and operator list must come from authenticated server state.
CREATE FUNCTION kits_advertiser_request_review.authorize(p_actor uuid,p_session uuid,p_operators uuid[],p_connection uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE owner_id uuid; c kitsnode_ads_private.connections%rowtype; subject uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_connection IS NULL THEN RETURN false; END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 SELECT user_id INTO owner_id FROM kitsnode_ads_private.connections WHERE id=p_connection;
 IF NOT FOUND OR owner_id IS NULL THEN RETURN false; END IF;
 -- Match withdrawal's subject fence; NOWAIT avoids user-row/advisory inversion.
 FOR subject IN SELECT DISTINCT x FROM unnest(ARRAY[p_actor,owner_id]) x ORDER BY x LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended(subject::text,0)) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=subject) THEN RETURN false; END IF;
  PERFORM 1 FROM auth.users WHERE id=subject AND aud='authenticated' AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
 END LOOP;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_connection AND user_id=owner_id AND status='read_connected' FOR UPDATE NOWAIT; IF NOT FOUND THEN RETURN false; END IF;
 -- A confirmed actual delegation guard must lock/revalidate owner, connection,
 -- revision and active consent within this SAME transaction, not trust input.
 RETURN kits_advertiser_request_review.delegation_guard(c.id,owner_id,c.revision);
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_request_review.authorize(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.kits_advertiser_request_read_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item kits_advertiser_request_review.preference%rowtype;
BEGIN
 IF NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO item FROM kits_advertiser_request_review.preference WHERE connection_id=p_scope;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'revision',0,'preferences',null); END IF;
 RETURN jsonb_build_object('ok',true,'revision',item.revision,'preferences',item.preferences);
END $$;
CREATE FUNCTION public.kits_advertiser_request_save_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_operation uuid,p_revision bigint,p_preferences jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='50ms' AS $$
DECLARE item kits_advertiser_request_review.preference%rowtype; previous kits_advertiser_request_review.operation%rowtype; current_revision bigint;
BEGIN
 IF p_operation IS NULL OR p_revision IS NULL OR p_revision<0 OR p_revision>=9007199254740991 OR NOT coalesce(kits_advertiser_request_review.valid_preferences(p_preferences),false) THEN RETURN jsonb_build_object('ok',false); END IF;
 -- Single-use idempotency ID serializes across all scopes.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(p_operation::text,0)) THEN RETURN jsonb_build_object('ok',false); END IF;
 IF NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO previous FROM kits_advertiser_request_review.operation WHERE id=p_operation;
 IF FOUND THEN
  IF previous.actor_id<>p_actor OR previous.session_id<>p_session OR previous.connection_id<>p_scope OR previous.expected_revision<>p_revision OR previous.preferences<>p_preferences THEN RETURN jsonb_build_object('ok',false); END IF;
  RETURN jsonb_build_object('ok',true,'revision',previous.saved_revision,'replayed',true);
 END IF;
 SELECT * INTO item FROM kits_advertiser_request_review.preference WHERE connection_id=p_scope FOR UPDATE NOWAIT;
 current_revision:=CASE WHEN FOUND THEN item.revision ELSE 0 END;
 IF current_revision<>p_revision THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 -- Recheck expiration after any earlier lock waits, and never wait indefinitely
 -- on a row held by a writer outside the expected connection lock order.
 IF NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 IF current_revision=0 THEN
  INSERT INTO kits_advertiser_request_review.preference(connection_id,revision,preferences) VALUES(p_scope,p_revision+1,p_preferences) ON CONFLICT(connection_id) DO NOTHING;
 ELSE
  UPDATE kits_advertiser_request_review.preference SET revision=p_revision+1,preferences=p_preferences,updated_at=clock_timestamp() WHERE connection_id=p_scope AND revision=p_revision;
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 -- An insert can wait for an external uncommitted unique-key conflict even
 -- after our earlier session check. Raise (rather than return) to roll back
 -- the just-written preference if expiry/revocation is observed after waiting.
 IF NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RAISE EXCEPTION 'authorization_changed' USING ERRCODE='K0001'; END IF;
 INSERT INTO kits_advertiser_request_review.operation(id,actor_id,session_id,connection_id,expected_revision,preferences,saved_revision) VALUES(p_operation,p_actor,p_session,p_scope,p_revision,p_preferences,p_revision+1);
 RETURN jsonb_build_object('ok',true,'revision',p_revision+1,'replayed',false);
EXCEPTION WHEN lock_not_available OR SQLSTATE 'K0001' THEN RETURN jsonb_build_object('ok',false);
END $$;
-- Deliberately no service grant while delegation and withdrawal are unresolved.
REVOKE ALL ON FUNCTION public.kits_advertiser_request_read_candidate(uuid,uuid,uuid[],uuid),public.kits_advertiser_request_save_candidate(uuid,uuid,uuid[],uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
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
