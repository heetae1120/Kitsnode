-- Independent MOCK timetable storage, disabled until explicitly provisioned.
-- No bidding, timers, network, triggers or changes to existing tables.
BEGIN;
CREATE SCHEMA kits_autobid_schedule_private;
REVOKE ALL ON SCHEMA kits_autobid_schedule_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE kits_autobid_schedule_private.scope (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, connection_id uuid NOT NULL,
 customer_id text NOT NULL, connection_revision bigint NOT NULL CHECK(connection_revision >= 0),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
 product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 max_bid integer NOT NULL CHECK(max_bid BETWEEN 50 AND 100000 AND max_bid % 10 = 0),
 active boolean NOT NULL DEFAULT false, revision bigint NOT NULL DEFAULT 0 CHECK(revision >= 0),
 windows jsonb NOT NULL DEFAULT '[]'::jsonb,
 UNIQUE(connection_id,product_id)
);
CREATE TABLE kits_autobid_schedule_private.assignment (
 actor_id uuid NOT NULL, scope_id uuid NOT NULL REFERENCES kits_autobid_schedule_private.scope(id),
 active boolean NOT NULL DEFAULT false, PRIMARY KEY(actor_id,scope_id)
);
CREATE TABLE kits_autobid_schedule_private.audit (
 operation_id uuid PRIMARY KEY, actor_id uuid NOT NULL, scope_id uuid NOT NULL REFERENCES kits_autobid_schedule_private.scope(id),
 expected_revision bigint NOT NULL, windows jsonb NOT NULL, saved_revision bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kits_autobid_schedule_private.scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_schedule_private.assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_schedule_private.audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kits_autobid_schedule_private FROM PUBLIC, anon, authenticated, service_role;

-- Called only by trusted server after validating bearer token with Auth; the DB
-- independently checks registry, session, assignment and current connection.
CREATE FUNCTION public.kits_autobid_mock_timetable(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_action text,p_operation uuid DEFAULT NULL,p_revision bigint DEFAULT NULL,p_windows jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; previous kits_autobid_schedule_private.audit%rowtype; member uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_operators IS NULL OR p_scope IS NULL OR p_action IS NULL OR p_action NOT IN ('load','save') THEN RETURN NULL; END IF;
 IF p_action='load' AND (p_operation IS NOT NULL OR p_revision IS NOT NULL OR p_windows IS NOT NULL) THEN RETURN NULL; END IF;
 IF p_action='save' AND (p_operation IS NULL OR p_revision IS NULL OR p_revision<0 OR jsonb_typeof(p_windows) IS DISTINCT FROM 'array') THEN RETURN NULL; END IF;
 IF p_action='save' THEN
  IF jsonb_array_length(p_windows) NOT BETWEEN 1 AND 42 THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) t(w) WHERE jsonb_typeof(w) IS DISTINCT FROM 'object' OR w-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(w ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(w) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) t(w) WHERE (w->>'day')::int NOT BETWEEN 0 AND 6 OR (w->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (w->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (w->>'startMinute')::int >= (w->>'endMinute')::int OR (w->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (w->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (w->>'maxBid')::int NOT BETWEEN 50 AND 100000 OR (w->>'maxBid')::int % 10 <> 0) THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) WITH ORDINALITY x(a,i) CROSS JOIN jsonb_array_elements(p_windows) WITH ORDINALITY y(b,j) WHERE x.i<y.j AND x.a->>'day'=y.b->>'day' AND (x.a->>'startMinute')::int<(y.b->>'endMinute')::int AND (y.b->>'startMinute')::int<(x.a->>'endMinute')::int) THEN RETURN NULL; END IF;
 END IF;
 PERFORM kitsnode_member_private.assert_ads_operator(p_actor,p_operators);
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF NOT FOUND OR NOT s.active THEN RETURN NULL; END IF;
 FOR member IN SELECT DISTINCT x FROM unnest(ARRAY[s.owner_id,p_actor]) x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(member::text,0));
  IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=member) THEN RETURN NULL; END IF;
 END LOOP;
 PERFORM 1 FROM auth.users WHERE id IN (s.owner_id,p_actor) ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM auth.users WHERE id IN (s.owner_id,p_actor) AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp())) <> (CASE WHEN s.owner_id=p_actor THEN 1 ELSE 2 END) THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp()) FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=s.connection_id AND user_id=s.owner_id FOR UPDATE; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope FOR UPDATE; IF NOT FOUND OR NOT s.active THEN RETURN NULL; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.assignment WHERE actor_id=p_actor AND scope_id=p_scope AND active FOR SHARE; IF NOT FOUND THEN RETURN NULL; END IF;
 IF c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision OR c.user_id<>s.owner_id OR c.id<>s.connection_id THEN RETURN NULL; END IF;
 IF p_action='load' THEN RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','revision',s.revision,'maxBid',s.max_bid,'windows',s.windows); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_windows) t(w) WHERE (w->>'maxBid')::int>s.max_bid) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_operation::text,0));
 SELECT * INTO previous FROM kits_autobid_schedule_private.audit WHERE operation_id=p_operation FOR UPDATE;
 IF FOUND THEN
  IF previous.actor_id<>p_actor OR previous.scope_id<>p_scope OR previous.expected_revision<>p_revision OR previous.windows<>p_windows THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','revision',previous.saved_revision,'replayed',true);
 END IF;
 IF s.revision<>p_revision THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 UPDATE kits_autobid_schedule_private.scope SET windows=p_windows,revision=revision+1 WHERE id=p_scope RETURNING * INTO s;
 INSERT INTO kits_autobid_schedule_private.audit(operation_id,actor_id,scope_id,expected_revision,windows,saved_revision) VALUES(p_operation,p_actor,p_scope,p_revision,p_windows,s.revision);
 RETURN jsonb_build_object('ok',true,'mode','shadow','execution','disabled','revision',s.revision,'replayed',false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_mock_timetable(uuid,uuid,uuid[],uuid,text,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_autobid_mock_timetable(uuid,uuid,uuid[],uuid,text,uuid,bigint,jsonb) TO service_role;
COMMIT;
