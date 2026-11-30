-- REVIEW ONLY: additive, mock-only origin evidence. Does not modify existing
-- observe RPC, enable the scheduler, touch scope/cap, or provide a bid writer.
BEGIN;
CREATE TABLE kits_autobid_schedule_private.mock_observation_origin (
 invocation_id uuid PRIMARY KEY REFERENCES kits_autobid_schedule_private.mock_observation(invocation_id) ON DELETE CASCADE,
 origin text NOT NULL CHECK(origin='cloudflare_mock_alias'),
 integration_version text NOT NULL CHECK(integration_version='cloudflare-mock-v1')
);
ALTER TABLE kits_autobid_schedule_private.mock_observation_origin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.mock_observation_origin FROM PUBLIC,anon,authenticated,service_role;

-- The fixed origin describes the trusted alias that performed the call, not
-- proof that a Cron event rather than an authorized manual trigger ran it.
-- Only a trusted server with service_role may execute this RPC. The alias must
-- call it only AFTER validating the separate Cloudflare secret, never allow an
-- HTTP request to specify origin, and keep its endpoint mock-only.
CREATE FUNCTION public.kits_formal_cf_mock_observe(p_invocation uuid,p_event text,p_status text,p_count integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE active boolean;
BEGIN
 SELECT enabled INTO active FROM kits_autobid_schedule_private.mock_observation_config WHERE id FOR SHARE;
 IF active IS DISTINCT FROM true OR p_invocation IS NULL THEN RETURN false; END IF;
 IF p_event='tick_started' AND p_status IS NULL AND p_count BETWEEN 0 AND 1 THEN
  INSERT INTO kits_autobid_schedule_private.mock_observation(invocation_id,candidate_count) VALUES(p_invocation,p_count) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO kits_autobid_schedule_private.mock_observation_origin(invocation_id,origin,integration_version)
  VALUES(p_invocation,'cloudflare_mock_alias','cloudflare-mock-v1');
  RETURN true;
 ELSIF p_event='tick_finished' AND p_count IS NULL AND p_status IN ('idle','recorded','skipped','blocked','unconfirmed') THEN
  UPDATE kits_autobid_schedule_private.mock_observation AS obs SET finished_at=clock_timestamp(),status=p_status
  WHERE obs.invocation_id=p_invocation AND obs.status IS NULL
    AND EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_observation_origin AS src
               WHERE src.invocation_id=obs.invocation_id AND src.origin='cloudflare_mock_alias' AND src.integration_version='cloudflare-mock-v1');
  RETURN FOUND;
 END IF;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_cf_mock_observe(uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_cf_mock_observe(uuid,text,text,integer) TO service_role;
COMMIT;
