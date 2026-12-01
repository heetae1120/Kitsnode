-- Add-on source. Never changes the reviewed base installation manifest,
-- enables a provider, activates an administrator, or starts a collector.
CREATE FUNCTION kitsnode_autobid_admin.valid_performance_payload(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE r jsonb; k text; v jsonb; seen integer[]:='{}'; h integer;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['status','hours','sourceTimes']<>'{}'::jsonb OR NOT(p ?& ARRAY['status','hours','sourceTimes'])
  OR jsonb_typeof(p->'status') IS DISTINCT FROM 'string' OR p->>'status' NOT IN('observed','no_data') OR jsonb_typeof(p->'hours') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'hours')>24 THEN RETURN false; END IF;
 IF (p->>'status'='observed')<>(jsonb_array_length(p->'hours')>0) THEN RETURN false; END IF;
 IF jsonb_typeof(p->'sourceTimes') IS DISTINCT FROM 'object' OR (p->'sourceTimes')-ARRAY['compTm','cycleBaseTm']<>'{}'::jsonb OR NOT((p->'sourceTimes') ?& ARRAY['compTm','cycleBaseTm']) THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['compTm','cycleBaseTm'] LOOP
  v:=p->'sourceTimes'->k; IF v<>'null'::jsonb THEN
   IF jsonb_typeof(v)<>'string' OR (v#>>'{}') !~ '^[0-9]{12}$' THEN RETURN false; END IF;
   IF substring(v#>>'{}',1,4)::integer<2000 THEN RETURN false; END IF;
   PERFORM make_timestamp(substring(v#>>'{}',1,4)::integer,substring(v#>>'{}',5,2)::integer,substring(v#>>'{}',7,2)::integer,substring(v#>>'{}',9,2)::integer,substring(v#>>'{}',11,2)::integer,0);
  END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(p->'hours') LOOP
  IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR r-ARRAY['hour','impressions','clicks','spendWon','purchases','purchaseRevenue','conversionType']<>'{}'::jsonb OR NOT(r ?& ARRAY['hour','impressions','clicks','spendWon','purchases','purchaseRevenue','conversionType']) THEN RETURN false; END IF;
  IF jsonb_typeof(r->'hour')<>'number' OR (r->>'hour') !~ '^(0|[1-9][0-9]?)$' THEN RETURN false; END IF;
  h:=(r->>'hour')::integer; IF h>23 OR h=ANY(seen) THEN RETURN false; END IF; seen:=array_append(seen,h);
  FOREACH k IN ARRAY ARRAY['impressions','clicks','spendWon','purchases','purchaseRevenue'] LOOP
   v:=r->k; IF v='null'::jsonb THEN CONTINUE; END IF;
   IF jsonb_typeof(v)<>'number' OR (v#>>'{}')::numeric<0 OR (v#>>'{}')::numeric>9007199254740991 OR (k<>'purchaseRevenue' AND trunc((v#>>'{}')::numeric)<>(v#>>'{}')::numeric) THEN RETURN false; END IF;
  END LOOP;
  IF r->>'conversionType' IS DISTINCT FROM (CASE WHEN r->'purchaseRevenue'='null'::jsonb THEN 'unknown' ELSE 'purchase' END) THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.valid_performance_payload(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.valid_performance_payload(jsonb) TO kitsnode_autobid_config_server;

CREATE TABLE kitsnode_autobid_admin.performance_days (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE CASCADE,
 product_id text CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 binding_fingerprint text CHECK(binding_fingerprint ~ '^[a-f0-9]{64}$'),
 metric_date date NOT NULL CHECK(metric_date>='2000-01-01'),
 observed_at_ms bigint NOT NULL CHECK(observed_at_ms BETWEEN 0 AND 8640000000000000),
 payload jsonb NOT NULL CHECK(kitsnode_autobid_admin.valid_performance_payload(payload)),
 expires_at timestamptz GENERATED ALWAYS AS ((metric_date+365)::timestamp AT TIME ZONE 'Asia/Seoul') STORED,
 CHECK((connection_id IS NULL AND product_id IS NULL AND binding_fingerprint IS NULL) OR (connection_id IS NOT NULL AND product_id IS NOT NULL AND binding_fingerprint IS NOT NULL)),
 CHECK(octet_length(payload::text)<=32768)
);
CREATE UNIQUE INDEX performance_days_scope_date ON kitsnode_autobid_admin.performance_days(connection_id,product_id,binding_fingerprint,metric_date) WHERE connection_id IS NOT NULL;
CREATE INDEX performance_days_expiry ON kitsnode_autobid_admin.performance_days(expires_at,id);
ALTER TABLE kitsnode_autobid_admin.performance_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.performance_days FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON kitsnode_autobid_admin.performance_days TO kitsnode_autobid_config_server;
CREATE POLICY config_server_select ON kitsnode_autobid_admin.performance_days FOR SELECT TO kitsnode_autobid_config_server USING(connection_id IS NOT NULL AND expires_at>clock_timestamp());
CREATE POLICY config_server_insert ON kitsnode_autobid_admin.performance_days FOR INSERT TO kitsnode_autobid_config_server WITH CHECK(connection_id IS NOT NULL AND expires_at>clock_timestamp());
CREATE POLICY config_server_update ON kitsnode_autobid_admin.performance_days FOR UPDATE TO kitsnode_autobid_config_server USING(connection_id IS NOT NULL AND expires_at>clock_timestamp()) WITH CHECK(connection_id IS NOT NULL AND expires_at>clock_timestamp());

-- Detach identifiers in the same connection transaction. Anonymous metrics
-- keep their original metric-date expiry; neither rebind nor logout revives them.
CREATE FUNCTION kitsnode_autobid_admin.detach_performance_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  UPDATE kitsnode_autobid_admin.performance_days SET connection_id=NULL,product_id=NULL,binding_fingerprint=NULL WHERE connection_id=OLD.id;
  RETURN OLD;
 END IF;
 IF (OLD.active AND NOT NEW.active) OR (OLD.read_allowed AND NOT NEW.read_allowed)
  OR OLD.owner_id IS DISTINCT FROM NEW.owner_id OR OLD.connection_generation IS DISTINCT FROM NEW.connection_generation OR OLD.delegation_generation IS DISTINCT FROM NEW.delegation_generation THEN
  UPDATE kitsnode_autobid_admin.performance_days SET connection_id=NULL,product_id=NULL,binding_fingerprint=NULL WHERE connection_id=OLD.id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.detach_performance_history() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER detach_performance_history_on_update AFTER UPDATE OF active,read_allowed,owner_id,connection_generation,delegation_generation ON kitsnode_autobid_admin.connections FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.detach_performance_history();
CREATE TRIGGER detach_performance_history_on_delete BEFORE DELETE ON kitsnode_autobid_admin.connections FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.detach_performance_history();

-- Dedicated owner maintenance only, never granted to the application group.
CREATE FUNCTION kitsnode_autobid_admin.purge_performance_history(p_limit integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE removed integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'invalid_limit'; END IF;
 WITH due AS (SELECT id FROM kitsnode_autobid_admin.performance_days WHERE expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED),
 removed_rows AS (DELETE FROM kitsnode_autobid_admin.performance_days p USING due WHERE p.id=due.id RETURNING p.id)
 SELECT count(*) INTO removed FROM removed_rows;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.purge_performance_history(integer) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
