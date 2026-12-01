-- Isolated synthetic PostgreSQL fixture. Not a migration or production auth/assignment schema.
-- The caller IDs are trusted ONLY because the test harness simulates a server
-- which has verified the bearer token. A real service must derive these values
-- from a verified session and protect functions with an appropriate DB role.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA isolated_request_review;
CREATE TABLE isolated_request_review.actor(id uuid PRIMARY KEY, active boolean NOT NULL, is_operator boolean NOT NULL);
CREATE TABLE isolated_request_review.session(id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES isolated_request_review.actor(id), active boolean NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE isolated_request_review.scope(id uuid PRIMARY KEY, active boolean NOT NULL, revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0 AND revision<=9007199254740991), preferences jsonb);
CREATE TABLE isolated_request_review.assignment(actor_id uuid NOT NULL REFERENCES isolated_request_review.actor(id), scope_id uuid NOT NULL REFERENCES isolated_request_review.scope(id), active boolean NOT NULL, PRIMARY KEY(actor_id,scope_id));
CREATE TABLE isolated_request_review.operation(id uuid PRIMARY KEY, actor_id uuid NOT NULL, session_id uuid NOT NULL, scope_id uuid NOT NULL, expected_revision bigint NOT NULL, preferences jsonb NOT NULL, saved_revision bigint NOT NULL);

-- Every access locks actor -> session -> assignment -> scope. Revocation UPDATE
-- of these rows therefore serializes with access through the transaction commit.
CREATE FUNCTION isolated_request_review.authorized(p_actor uuid,p_session uuid,p_scope uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM isolated_request_review.actor WHERE id=p_actor AND active AND is_operator FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM isolated_request_review.session WHERE id=p_session AND actor_id=p_actor AND active AND expires_at>clock_timestamp() FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM isolated_request_review.assignment WHERE actor_id=p_actor AND scope_id=p_scope AND active FOR SHARE; IF NOT FOUND THEN RETURN false; END IF;
 RETURN true;
END $$;
CREATE FUNCTION isolated_request_review.valid_preferences(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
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
CREATE FUNCTION isolated_request_review.read_request(p_actor uuid,p_session uuid,p_scope uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s isolated_request_review.scope%rowtype;
BEGIN
 IF NOT isolated_request_review.authorized(p_actor,p_session,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO s FROM isolated_request_review.scope WHERE id=p_scope AND active FOR SHARE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 -- A long scope-lock wait may outlive session expiry. Recheck after acquiring it.
 IF NOT isolated_request_review.authorized(p_actor,p_session,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 RETURN jsonb_build_object('ok',true,'revision',s.revision,'preferences',s.preferences);
END $$;
CREATE FUNCTION isolated_request_review.save_request(p_actor uuid,p_session uuid,p_scope uuid,p_operation uuid,p_revision bigint,p_preferences jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s isolated_request_review.scope%rowtype; op isolated_request_review.operation%rowtype;
BEGIN
 IF p_operation IS NULL OR p_revision IS NULL OR p_revision<0 OR p_revision>=9007199254740991 OR NOT coalesce(isolated_request_review.valid_preferences(p_preferences),false) THEN RETURN jsonb_build_object('ok',false); END IF;
 -- This lock makes same operation ID replay atomic even across scopes/processes.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 IF NOT isolated_request_review.authorized(p_actor,p_session,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO s FROM isolated_request_review.scope WHERE id=p_scope AND active FOR UPDATE; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 IF NOT isolated_request_review.authorized(p_actor,p_session,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO op FROM isolated_request_review.operation WHERE id=p_operation;
 IF FOUND THEN
  IF op.actor_id<>p_actor OR op.session_id<>p_session OR op.scope_id<>p_scope OR op.expected_revision<>p_revision OR op.preferences<>p_preferences THEN RETURN jsonb_build_object('ok',false); END IF;
  RETURN jsonb_build_object('ok',true,'revision',op.saved_revision,'replayed',true);
 END IF;
 IF s.revision<>p_revision THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict'); END IF;
 UPDATE isolated_request_review.scope SET revision=revision+1,preferences=p_preferences WHERE id=p_scope RETURNING * INTO s;
 INSERT INTO isolated_request_review.operation(id,actor_id,session_id,scope_id,expected_revision,preferences,saved_revision) VALUES(p_operation,p_actor,p_session,p_scope,p_revision,p_preferences,s.revision);
 RETURN jsonb_build_object('ok',true,'revision',s.revision,'replayed',false);
END $$;
