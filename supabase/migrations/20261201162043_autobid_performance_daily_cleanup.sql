-- Reviewed add-on source. It creates no schedule, activates no administrator,
-- changes none of the immutable performance-history helper definitions, and
-- does not contact advertising services.
CREATE TABLE kitsnode_member_private.performance_cleanup_installation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 schema_sha256 text NOT NULL CHECK(schema_sha256 ~ '^[a-f0-9]{64}$'),
 job_id bigint NOT NULL CHECK(job_id>0),
 installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_run_at timestamptz,
 last_removed integer CHECK(last_removed BETWEEN 0 AND 100000)
);
ALTER TABLE kitsnode_member_private.performance_cleanup_installation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_member_private.performance_cleanup_installation FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.run_performance_history_cleanup() RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE batch integer; total integer:=0; attempt integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('kitsnode-performance-history-expiry-v1',0)) THEN RETURN 0; END IF;
 FOR attempt IN 1..100 LOOP
  batch:=kitsnode_autobid_admin.purge_performance_history(1000);
  IF batch IS NULL OR batch<0 OR batch>1000 THEN RAISE EXCEPTION 'invalid_cleanup_count'; END IF;
  total:=total+batch;
  EXIT WHEN batch<1000;
 END LOOP;
 UPDATE kitsnode_member_private.performance_cleanup_installation SET last_run_at=clock_timestamp(),last_removed=total WHERE singleton;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.run_performance_history_cleanup() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
