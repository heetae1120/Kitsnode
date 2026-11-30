-- Production-installable, mock-only observation foundation. It installs no
-- scheduler, mail sender, credentials, provider calls or bid writer.
-- Observation starts disabled and cannot be enabled via these RPCs. Before a
-- reviewed future activation, establish bounded retention, an independent
-- monitor and mail delivery; otherwise do not enable the worker or this gate.
BEGIN;
CREATE TABLE kits_autobid_schedule_private.mock_observation_config (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false
);
INSERT INTO kits_autobid_schedule_private.mock_observation_config(id) VALUES(true);
CREATE TABLE kits_autobid_schedule_private.mock_observation (
 invocation_id uuid PRIMARY KEY,
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 candidate_count integer NOT NULL CHECK(candidate_count BETWEEN 0 AND 1),
 status text CHECK(status IN ('idle','recorded','skipped','blocked','unconfirmed')),
 CHECK((finished_at IS NULL)=(status IS NULL))
);
CREATE INDEX mock_observation_started_idx ON kits_autobid_schedule_private.mock_observation(started_at DESC);
CREATE INDEX mock_observation_unfinished_idx ON kits_autobid_schedule_private.mock_observation(started_at) WHERE status IS NULL;
CREATE INDEX mock_observation_failures_idx ON kits_autobid_schedule_private.mock_observation(started_at) WHERE status IN ('blocked','unconfirmed');
ALTER TABLE kits_autobid_schedule_private.mock_observation_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE kits_autobid_schedule_private.mock_observation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.mock_observation_config,kits_autobid_schedule_private.mock_observation FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.kits_formal_mock_observe(p_invocation uuid,p_event text,p_status text,p_count integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE active boolean;
BEGIN
 SELECT enabled INTO active FROM kits_autobid_schedule_private.mock_observation_config WHERE id FOR SHARE;
 IF active IS DISTINCT FROM true OR p_invocation IS NULL THEN RETURN false; END IF;
 IF p_event='tick_started' AND p_status IS NULL AND p_count BETWEEN 0 AND 1 THEN
  INSERT INTO kits_autobid_schedule_private.mock_observation(invocation_id,candidate_count) VALUES(p_invocation,p_count) ON CONFLICT DO NOTHING;
  RETURN FOUND;
 ELSIF p_event='tick_finished' AND p_count IS NULL AND p_status IN ('idle','recorded','skipped','blocked','unconfirmed') THEN
  UPDATE kits_autobid_schedule_private.mock_observation SET finished_at=clock_timestamp(),status=p_status WHERE invocation_id=p_invocation AND status IS NULL;
  RETURN FOUND;
 END IF;
 RETURN false;
END $$;

CREATE FUNCTION public.kits_formal_mock_health(p_stale_after_seconds integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t timestamptz:=clock_timestamp(); last_start timestamptz; pending bigint; failures bigint; active boolean;
BEGIN
 IF p_stale_after_seconds IS NULL OR p_stale_after_seconds NOT BETWEEN 60 AND 86400 THEN RETURN NULL; END IF;
 SELECT enabled INTO active FROM kits_autobid_schedule_private.mock_observation_config WHERE id FOR SHARE;
 IF active IS DISTINCT FROM true THEN RETURN NULL; END IF;
 SELECT max(started_at) INTO last_start FROM kits_autobid_schedule_private.mock_observation;
 SELECT count(*) INTO pending FROM kits_autobid_schedule_private.mock_observation WHERE status IS NULL AND started_at<t-make_interval(secs=>p_stale_after_seconds);
 SELECT count(*) INTO failures FROM kits_autobid_schedule_private.mock_observation WHERE status IN ('blocked','unconfirmed') AND started_at>=t-interval '24 hours';
 RETURN jsonb_build_object('observedAt',t,'lastStartedAt',last_start,'stale',last_start IS NULL OR last_start<t-make_interval(secs=>p_stale_after_seconds),'unfinished',pending,'failures24h',failures);
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_observe(uuid,text,text,integer),public.kits_formal_mock_health(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_observe(uuid,text,text,integer),public.kits_formal_mock_health(integer) TO service_role;
COMMIT;
