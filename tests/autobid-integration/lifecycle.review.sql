-- Isolated design candidate, not an operational migration or authorization API.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE TABLE kits_autobid_schedule_private.test_retained_result(id uuid PRIMARY KEY, result jsonb NOT NULL);
REVOKE ALL ON kits_autobid_schedule_private.test_retained_result FROM PUBLIC,anon,authenticated,service_role;
-- The authenticated application must supply a verified owner and connection.
-- The call below executes the existing disconnect RPC inside this transaction.
CREATE FUNCTION kits_autobid_schedule_private.test_disconnect(p_owner uuid,p_connection uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s record;
BEGIN
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 PERFORM 1 FROM auth.users WHERE id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM kitsnode_ads_private.connections WHERE id=p_connection AND user_id=p_owner FOR UPDATE; IF NOT FOUND THEN RETURN false; END IF;
 FOR s IN SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=p_owner AND connection_id=p_connection ORDER BY id FOR UPDATE LOOP
  UPDATE kits_autobid_schedule_private.scope SET active=false,revision=revision+1,windows='[]'::jsonb WHERE id=s.id;
  UPDATE kits_autobid_schedule_private.test_consent SET allowed=false WHERE scope_id=s.id;
  UPDATE kits_autobid_schedule_private.mock_claim SET state='expired' WHERE scope_id=s.id AND state='claimed';
 END LOOP;
 IF NOT public.kits_ads_disconnect(p_owner,p_connection) THEN RAISE EXCEPTION 'disconnect_failed'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_disconnect(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Real withdrawal deletes the connection first, then deletes auth.users. The
-- auth row is already locked: no waiting behind other worker/member locks.
CREATE FUNCTION kits_autobid_schedule_private.test_before_auth_delete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE alias_id uuid:=gen_random_uuid();
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('test-autobid-retention',0)) OR NOT pg_try_advisory_xact_lock(hashtextextended(OLD.id::text,0)) THEN RAISE EXCEPTION 'autobid_busy' USING ERRCODE='55P03'; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 INSERT INTO kits_autobid_schedule_private.test_retained_result SELECT gen_random_uuid(),c.result FROM kits_autobid_schedule_private.mock_claim c JOIN kits_autobid_schedule_private.scope s ON s.id=c.scope_id WHERE s.owner_id=OLD.id AND c.state='recorded' AND c.result IS NOT NULL;
 DELETE FROM kits_autobid_schedule_private.mock_claim WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.test_consent WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.audit WHERE scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.assignment WHERE actor_id=OLD.id OR scope_id IN(SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id);
 DELETE FROM kits_autobid_schedule_private.scope WHERE owner_id=OLD.id;
 UPDATE kits_autobid_schedule_private.audit SET actor_id=alias_id WHERE actor_id=OLD.id;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_before_auth_delete() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER test_autobid_retention BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION kits_autobid_schedule_private.test_before_auth_delete();
-- To avoid user-row/advisory inversion with the worker, the test wrapper takes
-- the worker's global and member locks before the existing direct function.
CREATE FUNCTION kits_autobid_schedule_private.test_withdraw(p_owner uuid,p_operators uuid[]) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 RETURN public.kits_customer_withdraw_direct(p_owner,p_operators);
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.test_withdraw(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
