-- Isolated draft candidate. No production migration, permission or writer.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA kits_product_draft_review;
REVOKE ALL ON SCHEMA kits_product_draft_review FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kits_product_draft_review.draft(connection_id uuid NOT NULL,product_id text NOT NULL,generation uuid NOT NULL,revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),settings jsonb NOT NULL,PRIMARY KEY(connection_id,product_id));
CREATE TABLE kits_product_draft_review.event(id uuid PRIMARY KEY,actor_id uuid NOT NULL,session_id uuid NOT NULL,connection_id uuid NOT NULL,product_id text NOT NULL,generation uuid NOT NULL,expected_revision bigint NOT NULL,settings jsonb NOT NULL,saved_revision bigint NOT NULL);
ALTER TABLE kits_product_draft_review.draft ENABLE ROW LEVEL SECURITY;ALTER TABLE kits_product_draft_review.event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_product_draft_review FROM PUBLIC,anon,authenticated,service_role;
-- No trusted real Naver target source is connected. Never trust the submitted ID.
CREATE FUNCTION kits_product_draft_review.target_verified(p_connection uuid,p_owner uuid,p_connection_revision bigint,p_product text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION kits_product_draft_review.valid_windows(w jsonb,lo integer,hi integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(w) IS DISTINCT FROM 'array' OR jsonb_array_length(w) NOT BETWEEN 1 AND 42 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE jsonb_typeof(v) IS DISTINCT FROM 'object' OR v-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(v ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(v) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'number' OR (p.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE (v->>'day')::int NOT BETWEEN 0 AND 6 OR (v->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (v->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (v->>'startMinute')::int >= (v->>'endMinute')::int OR (v->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (v->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (v->>'maxBid')::int NOT BETWEEN lo AND hi OR (v->>'maxBid')::int%10<>0) THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w) WITH ORDINALITY a(v,i) CROSS JOIN jsonb_array_elements(w) WITH ORDINALITY b(v,i) WHERE a.i<b.i AND a.v->>'day'=b.v->>'day' AND (a.v->>'startMinute')::int<(b.v->>'endMinute')::int AND (b.v->>'startMinute')::int<(a.v->>'endMinute')::int);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION kits_product_draft_review.valid_settings(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text; n bigint; lo integer; hi integer;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['minBid','maxBid','maxChange','windows','dailyBudget']<>'{}'::jsonb OR NOT(p ?& ARRAY['minBid','maxBid','maxChange','windows','dailyBudget']) THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['minBid','maxBid','maxChange'] LOOP IF jsonb_typeof(p->k) IS DISTINCT FROM 'number' OR p->>k !~ '^(0|[1-9][0-9]{0,5})$' THEN RETURN false; END IF; END LOOP;
 lo:=(p->>'minBid')::integer;hi:=(p->>'maxBid')::integer;n:=(p->>'maxChange')::bigint;
 IF lo<50 OR hi>100000 OR lo>hi OR lo%10<>0 OR hi%10<>0 OR n<10 OR n>100000 OR n%10<>0 OR NOT kits_product_draft_review.valid_windows(p->'windows',lo,hi) THEN RETURN false; END IF;
 IF p->'dailyBudget'<>'null'::jsonb AND (jsonb_typeof(p->'dailyBudget') IS DISTINCT FROM 'number' OR p->>'dailyBudget' !~ '^(0|[1-9][0-9]{0,9})$' OR (p->>'dailyBudget')::bigint>1000000000) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION kits_product_draft_review.authorize(p_actor uuid,p_session uuid,p_operators uuid[],p_connection uuid,p_product text,p_generation uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c kitsnode_ads_private.connections%rowtype; g kits_advertiser_request_review.connection_generation%rowtype;
BEGIN
 IF p_product IS NULL OR p_product !~ '^nad-[A-Za-z0-9-]{1,100}$' OR NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_connection) THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_connection;
 SELECT * INTO g FROM kits_advertiser_request_review.connection_generation WHERE connection_id=p_connection FOR SHARE NOWAIT;
 IF NOT FOUND OR g.owner_id<>c.user_id OR g.connection_revision<>c.revision OR (p_generation IS NOT NULL AND g.generation<>p_generation) THEN RETURN NULL; END IF;
 IF NOT coalesce(kits_product_draft_review.target_verified(c.id,c.user_id,c.revision,p_product),false) THEN RETURN NULL; END IF;
 RETURN g.generation;
EXCEPTION WHEN lock_not_available OR insufficient_privilege THEN RETURN NULL;
END $$;
CREATE FUNCTION public.kits_autobid_product_draft_read_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_connection uuid,p_product text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='50ms' AS $$
DECLARE g uuid; d kits_product_draft_review.draft%rowtype;
BEGIN
 g:=kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product);IF g IS NULL THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO d FROM kits_product_draft_review.draft WHERE connection_id=p_connection AND product_id=p_product FOR SHARE NOWAIT;
 IF NOT FOUND THEN
  IF kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,g) IS DISTINCT FROM g THEN RETURN jsonb_build_object('ok',false); END IF;
  RETURN jsonb_build_object('ok',true,'generation',g,'revision',0,'settings',null);
 END IF;
 IF d.generation<>g OR kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,g) IS DISTINCT FROM g THEN RETURN jsonb_build_object('ok',false); END IF;
 RETURN jsonb_build_object('ok',true,'generation',g,'revision',d.revision,'settings',d.settings);
EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('ok',false);
END $$;
CREATE FUNCTION public.kits_autobid_product_draft_save_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_connection uuid,p_product text,p_generation uuid,p_operation uuid,p_revision bigint,p_settings jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='50ms' AS $$
DECLARE g uuid; d kits_product_draft_review.draft%rowtype; e kits_product_draft_review.event%rowtype; current_revision bigint;
BEGIN
 IF p_generation IS NULL OR p_operation IS NULL OR p_revision IS NULL OR p_revision<0 OR p_revision>=9007199254740991 OR NOT coalesce(kits_product_draft_review.valid_settings(p_settings),false) THEN RETURN jsonb_build_object('ok',false); END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended(p_operation::text,0)) THEN RETURN jsonb_build_object('ok',false); END IF;
 g:=kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,p_generation);IF g IS NULL THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO e FROM kits_product_draft_review.event WHERE id=p_operation;
 IF FOUND THEN
  IF e.actor_id<>p_actor OR e.session_id<>p_session OR e.connection_id<>p_connection OR e.product_id<>p_product OR e.generation<>g OR e.expected_revision<>p_revision OR e.settings<>p_settings THEN RETURN jsonb_build_object('ok',false); END IF;
  RETURN jsonb_build_object('ok',true,'revision',e.saved_revision,'replayed',true);
 END IF;
 SELECT * INTO d FROM kits_product_draft_review.draft WHERE connection_id=p_connection AND product_id=p_product FOR UPDATE NOWAIT;
 IF FOUND AND d.generation<>g THEN RETURN jsonb_build_object('ok',false); END IF;
 current_revision:=CASE WHEN FOUND THEN d.revision ELSE 0 END;IF current_revision<>p_revision THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 IF kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,g) IS DISTINCT FROM g THEN RETURN jsonb_build_object('ok',false); END IF;
 IF current_revision=0 THEN INSERT INTO kits_product_draft_review.draft(connection_id,product_id,generation,revision,settings) VALUES(p_connection,p_product,g,1,p_settings) ON CONFLICT DO NOTHING;
 ELSE UPDATE kits_product_draft_review.draft SET revision=p_revision+1,settings=p_settings WHERE connection_id=p_connection AND product_id=p_product AND generation=g AND revision=p_revision; END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 IF kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,g) IS DISTINCT FROM g THEN RAISE EXCEPTION 'authorization_changed' USING ERRCODE='K0001'; END IF;
 INSERT INTO kits_product_draft_review.event VALUES(p_operation,p_actor,p_session,p_connection,p_product,g,p_revision,p_settings,p_revision+1);
 IF kits_product_draft_review.authorize(p_actor,p_session,p_operators,p_connection,p_product,g) IS DISTINCT FROM g THEN RAISE EXCEPTION 'authorization_changed' USING ERRCODE='K0001'; END IF;
 RETURN jsonb_build_object('ok',true,'revision',p_revision+1,'replayed',false);
EXCEPTION WHEN lock_not_available OR SQLSTATE 'K0001' THEN RETURN jsonb_build_object('ok',false);
END $$;
REVOKE ALL ON FUNCTION kits_product_draft_review.target_verified(uuid,uuid,bigint,text),kits_product_draft_review.valid_windows(jsonb,integer,integer),kits_product_draft_review.valid_settings(jsonb),kits_product_draft_review.authorize(uuid,uuid,uuid[],uuid,text,uuid),public.kits_autobid_product_draft_read_candidate(uuid,uuid,uuid[],uuid,text),public.kits_autobid_product_draft_save_candidate(uuid,uuid,uuid[],uuid,text,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
