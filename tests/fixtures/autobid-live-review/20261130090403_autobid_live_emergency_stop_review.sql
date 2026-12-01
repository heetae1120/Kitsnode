-- REVIEW ONLY: no production deployment, no grant and no live start function.
-- The existing authorized mock stop writes mock_control under its row lock.
-- This makes that existing stop also pause live control in the SAME transaction.
-- It never starts live execution when the mock control is resumed.
-- Scheduler code must never acquire mock_control after live.control; any
-- future code doing so must be reviewed for lock order and deadlock risks.
BEGIN;
CREATE FUNCTION kits_autobid_live_private.stop_from_mock_control() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.enabled IS FALSE THEN
  UPDATE kits_autobid_live_private.control SET enabled=false WHERE id AND enabled;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.stop_from_mock_control() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER live_stop_from_mock_control AFTER UPDATE OF enabled ON kits_autobid_schedule_private.mock_control
 FOR EACH ROW EXECUTE FUNCTION kits_autobid_live_private.stop_from_mock_control();
COMMIT;
