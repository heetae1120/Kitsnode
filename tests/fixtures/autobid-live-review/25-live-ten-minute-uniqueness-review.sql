-- ISOLATED REVIEW CANDIDATE ONLY. Never apply directly to production.
-- Complement, do not replace, minute-level DB time checks in reserve,
-- mark_sending and consume. All historic attempts, including failed and
-- unconfirmed attempts, retain the bucket and cannot be silently retried.
-- Existing duplicate buckets cause this migration to fail; no data is deleted.
BEGIN;
CREATE UNIQUE INDEX live_attempt_one_per_ten_minute_rule_review
 ON kits_autobid_live_candidate.attempt
 (rule_id, date_bin('10 minutes'::interval, tick_start, '2000-01-01 00:00:00+00'::timestamptz));
COMMIT;
