-- REVIEW ONLY. Dedicated snapshot for the authorized mock-only test change.
-- Contains prior and next timetable data; no credentials or provider writer.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM kits_autobid_schedule_private.mock_control WHERE id AND NOT enabled FOR UPDATE) THEN RAISE EXCEPTION 'mock_must_be_stopped'; END IF;
END $$;
CREATE TABLE kits_autobid_schedule_private.mock_trial_scope_changes (
 change_id uuid PRIMARY KEY, scope_id uuid NOT NULL REFERENCES kits_autobid_schedule_private.scope(id),
 source text NOT NULL CHECK(source='user_requested_mock_trial'),
 before_revision bigint NOT NULL, before_max_bid integer NOT NULL, before_windows jsonb NOT NULL,
 after_revision bigint NOT NULL, after_max_bid integer NOT NULL, after_windows jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), restored_at timestamptz, restored_revision bigint,
 CHECK((restored_at IS NULL)=(restored_revision IS NULL))
);
ALTER TABLE kits_autobid_schedule_private.mock_trial_scope_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.mock_trial_scope_changes FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
