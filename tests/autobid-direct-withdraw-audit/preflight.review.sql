-- Review-only fail-closed preflight, NOT a migration and not a retention policy.
-- This makes the trial-snapshot collision explicit without deleting records.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE FUNCTION candidate_mock.review_withdraw(p_subject uuid,p_operator_ids uuid[]) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_subject IS NULL OR p_operator_ids IS NULL THEN RETURN 'configuration_unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=p_subject ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes t JOIN kits_autobid_schedule_private.scope s ON s.id=t.scope_id WHERE s.owner_id=p_subject) THEN RETURN 'retention_review_required'; END IF;
 RETURN public.kits_customer_withdraw_direct(p_subject,p_operator_ids);
END $$;
REVOKE ALL ON FUNCTION candidate_mock.review_withdraw(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
