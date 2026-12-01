-- ISOLATED REVIEW ONLY. One-year retention is anchored to withdrawal cleanup.
-- Never install on a hosted DB; this is not an approved migration.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA autobid_trial_retention_review;
REVOKE ALL ON SCHEMA autobid_trial_retention_review FROM PUBLIC,anon,authenticated,service_role;
-- No user, scope, connection, product, source change ID or reusable mapping.
CREATE TABLE autobid_trial_retention_review.retained_snapshot (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), batch uuid NOT NULL,
 before_max_bid integer NOT NULL, before_windows jsonb NOT NULL,
 after_max_bid integer NOT NULL, after_windows jsonb NOT NULL,
 created_at timestamptz NOT NULL, restored_at timestamptz,
 archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz GENERATED ALWAYS AS (((archived_at AT TIME ZONE 'UTC') + interval '1 year') AT TIME ZONE 'UTC') STORED
);
ALTER TABLE autobid_trial_retention_review.retained_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON autobid_trial_retention_review.retained_snapshot FROM PUBLIC,anon,authenticated,service_role;
-- No caller-supplied clock. The unmounted worker may delete at most 1,000
-- expired rows per invocation. No cron or execution grant is installed.
CREATE FUNCTION autobid_trial_retention_review.purge_expired() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE removed integer;
BEGIN
 WITH expired AS (
  SELECT id FROM autobid_trial_retention_review.retained_snapshot
  WHERE expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT 1000 FOR UPDATE SKIP LOCKED
 ), deleted AS (
  DELETE FROM autobid_trial_retention_review.retained_snapshot s USING expired e WHERE s.id=e.id RETURNING 1
 ) SELECT count(*) INTO removed FROM deleted;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION autobid_trial_retention_review.purge_expired() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION autobid_trial_retention_review.safe_windows(w jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(w) IS DISTINCT FROM 'array' OR jsonb_array_length(w)>42 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) x(v) WHERE jsonb_typeof(v) IS DISTINCT FROM 'object' OR v-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(v ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(v) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(w) x(v) WHERE (v->>'day')::int NOT BETWEEN 0 AND 6 OR (v->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (v->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (v->>'startMinute')::int>=(v->>'endMinute')::int OR (v->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (v->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (v->>'maxBid')::int NOT BETWEEN 50 AND 100000 OR (v->>'maxBid')::int%10<>0) THEN RETURN false; END IF;
 RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION autobid_trial_retention_review.safe_windows(jsonb) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION kitsnode_member_private.cleanup_formal_withdrawal_ads(uuid,uuid) RENAME TO cleanup_formal_without_trial_review;
CREATE FUNCTION kitsnode_member_private.cleanup_formal_withdrawal_ads(p_subject uuid,p_request uuid) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE batch_id uuid:=gen_random_uuid(); outcome text;
BEGIN
 IF p_subject IS NULL OR p_request IS NULL THEN RETURN 'not_blocked'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 IF NOT EXISTS(SELECT FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=p_subject AND request_id=p_request) THEN RETURN 'not_blocked'; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=p_subject ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM kits_autobid_schedule_private.scope s JOIN kitsnode_ads_private.connections c ON c.id=s.connection_id WHERE (s.owner_id=p_subject AND c.user_id IS DISTINCT FROM p_subject) OR (c.user_id=p_subject AND s.owner_id IS DISTINCT FROM p_subject)) THEN RETURN 'shared_reference'; END IF;
 IF EXISTS(SELECT FROM kits_autobid_schedule_private.scope WHERE owner_id=p_subject) AND NOT EXISTS(SELECT FROM auth.users WHERE id=p_subject) THEN RETURN 'legacy_review_required'; END IF;
 PERFORM 1 FROM kits_autobid_schedule_private.mock_trial_scope_changes t JOIN kits_autobid_schedule_private.scope s ON s.id=t.scope_id WHERE s.owner_id=p_subject ORDER BY t.change_id FOR UPDATE OF t;
 IF EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes t JOIN kits_autobid_schedule_private.scope s ON s.id=t.scope_id WHERE s.owner_id=p_subject AND (t.before_max_bid NOT BETWEEN 50 AND 100000 OR t.after_max_bid NOT BETWEEN 50 AND 100000 OR t.before_max_bid%10<>0 OR t.after_max_bid%10<>0 OR NOT autobid_trial_retention_review.safe_windows(t.before_windows) OR NOT autobid_trial_retention_review.safe_windows(t.after_windows))) THEN RETURN 'retention_review_required'; END IF;
 INSERT INTO autobid_trial_retention_review.retained_snapshot(batch,before_max_bid,before_windows,after_max_bid,after_windows,created_at,restored_at)
 SELECT batch_id,t.before_max_bid,t.before_windows,t.after_max_bid,t.after_windows,t.created_at,t.restored_at FROM kits_autobid_schedule_private.mock_trial_scope_changes t JOIN kits_autobid_schedule_private.scope s ON s.id=t.scope_id WHERE s.owner_id=p_subject;
 DELETE FROM kits_autobid_schedule_private.mock_trial_scope_changes t USING kits_autobid_schedule_private.scope s WHERE s.id=t.scope_id AND s.owner_id=p_subject;
 outcome:=kitsnode_member_private.cleanup_formal_without_trial_review(p_subject,p_request);
 IF outcome IS DISTINCT FROM 'cleaned' THEN RAISE EXCEPTION 'trial_retention_cleanup_failed'; END IF;
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION kitsnode_member_private.cleanup_formal_without_trial_review(uuid,uuid),kitsnode_member_private.cleanup_formal_withdrawal_ads(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
