-- Operational source for the administrator server. Applying is a separate
-- deployment step; this migration never enables API transport or a scheduler.
-- Direct DB access is reserved for a dedicated trusted server connection.
CREATE SCHEMA kitsnode_autobid_admin;
REVOKE ALL ON SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kitsnode_autobid_admin.valid_preferences(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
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

CREATE TABLE kitsnode_autobid_admin.connections (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 customer_id text NOT NULL CHECK(customer_id ~ '^[1-9][0-9]{0,15}$'),
 ad_account_id text NOT NULL CHECK(ad_account_id ~ '^[1-9][0-9]{0,15}$'),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 connection_generation uuid NOT NULL,
 delegation_generation uuid NOT NULL,
 active boolean NOT NULL DEFAULT false,
 read_allowed boolean NOT NULL DEFAULT false,
 configure_allowed boolean NOT NULL DEFAULT false,
 write_allowed boolean NOT NULL DEFAULT false,
 evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 500),
 terms_version text NOT NULL CHECK(length(terms_version) BETWEEN 1 AND 100),
 delegation_scope text NOT NULL CHECK(length(delegation_scope) BETWEEN 1 AND 2000),
 delegation_expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(NOT (configure_allowed OR write_allowed) OR read_allowed)
);
-- One active internal binding per provider account. Reconnection to a different
-- internal identity needs explicit disconnection and new reviewed evidence.
CREATE UNIQUE INDEX connections_active_customer ON kitsnode_autobid_admin.connections(customer_id) WHERE active;
CREATE UNIQUE INDEX connections_active_account ON kitsnode_autobid_admin.connections(ad_account_id) WHERE active;
CREATE TABLE kitsnode_autobid_admin.product_targets (
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE RESTRICT,
 product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
 connection_generation uuid NOT NULL,
 delegation_generation uuid NOT NULL,
 active boolean NOT NULL DEFAULT false,
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 verified_until timestamptz NOT NULL,
 PRIMARY KEY(connection_id,product_id),
 CHECK(verified_until>verified_at)
);
CREATE TABLE kitsnode_autobid_admin.preferences (
 connection_id uuid PRIMARY KEY REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE RESTRICT,
 generation uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 preferences jsonb NOT NULL CHECK(kitsnode_autobid_admin.valid_preferences(preferences)),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE kitsnode_autobid_admin.product_drafts (
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE RESTRICT,
 product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 generation uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 settings jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(connection_id,product_id)
);
CREATE TABLE kitsnode_autobid_admin.operations (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('connection','disconnect','preferences','product')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE kitsnode_autobid_admin.request_limits (
 actor_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
 window_start bigint NOT NULL CHECK(window_start>=0),
 count integer NOT NULL CHECK(count BETWEEN 1 AND 121)
);
ALTER TABLE kitsnode_autobid_admin.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.product_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.product_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.request_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kitsnode_autobid_admin.valid_windows(w jsonb,lo integer,hi integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(w) IS DISTINCT FROM 'array' OR jsonb_array_length(w) NOT BETWEEN 1 AND 42 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE jsonb_typeof(v) IS DISTINCT FROM 'object' OR v-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(v ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(v) p WHERE jsonb_typeof(p.value) IS DISTINCT FROM 'number' OR (p.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) e(v) WHERE (v->>'day')::int NOT BETWEEN 0 AND 6 OR (v->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (v->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (v->>'startMinute')::int >= (v->>'endMinute')::int OR (v->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (v->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (v->>'maxBid')::int NOT BETWEEN lo AND hi OR (v->>'maxBid')::int%10<>0) THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w) WITH ORDINALITY a(v,i) CROSS JOIN jsonb_array_elements(w) WITH ORDINALITY b(v,i) WHERE a.i<b.i AND a.v->>'day'=b.v->>'day' AND (a.v->>'startMinute')::int<(b.v->>'endMinute')::int AND (b.v->>'startMinute')::int<(a.v->>'endMinute')::int);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION kitsnode_autobid_admin.valid_settings(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k text; n bigint; lo integer; hi integer;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['minBid','maxBid','maxChange','windows','dailyBudget']<>'{}'::jsonb OR NOT(p ?& ARRAY['minBid','maxBid','maxChange','windows','dailyBudget']) THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['minBid','maxBid','maxChange'] LOOP IF jsonb_typeof(p->k) IS DISTINCT FROM 'number' OR p->>k !~ '^(0|[1-9][0-9]{0,5})$' THEN RETURN false; END IF; END LOOP;
 lo:=(p->>'minBid')::integer;hi:=(p->>'maxBid')::integer;n:=(p->>'maxChange')::bigint;
 IF lo<50 OR hi>100000 OR lo>hi OR lo%10<>0 OR hi%10<>0 OR n<10 OR n>100000 OR n%10<>0 OR NOT kitsnode_autobid_admin.valid_windows(p->'windows',lo,hi) THEN RETURN false; END IF;
 IF p->'dailyBudget'<>'null'::jsonb AND (jsonb_typeof(p->'dailyBudget') IS DISTINCT FROM 'number' OR p->>'dailyBudget' !~ '^(0|[1-9][0-9]{0,9})$' OR (p->>'dailyBudget')::bigint>1000000000) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;

ALTER TABLE kitsnode_autobid_admin.product_drafts ADD CONSTRAINT product_draft_valid_settings CHECK(kitsnode_autobid_admin.valid_settings(settings));
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;
