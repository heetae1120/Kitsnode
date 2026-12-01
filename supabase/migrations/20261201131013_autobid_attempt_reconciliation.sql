-- Server-only manual reconciliation. Current price is an observation, never
-- evidence that an older ambiguous PUT succeeded. No endpoint or job is added.
ALTER TABLE kitsnode_autobid_execution.attempts
  ADD COLUMN connection_id uuid,
  ADD COLUMN campaign_id text,
  ADD COLUMN group_id text,
  ADD COLUMN attempt_version bigint NOT NULL DEFAULT 0 CHECK(attempt_version BETWEEN 0 AND 9007199254740990);
-- Old rows deliberately remain unbound: deriving their historical hierarchy
-- from a mutable current rule would fabricate evidence. They cannot use this
-- reconciliation path until independently verified historical proof exists.
ALTER TABLE kitsnode_autobid_execution.attempts ADD CONSTRAINT attempt_historical_binding_shape CHECK(
  (connection_id IS NULL AND campaign_id IS NULL AND group_id IS NULL) OR
  (connection_id IS NOT NULL AND campaign_id IS NOT NULL AND group_id IS NOT NULL AND campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$' AND group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'));
ALTER TABLE kitsnode_autobid_execution.attempts DROP CONSTRAINT attempts_state_check;
ALTER TABLE kitsnode_autobid_execution.attempts ADD CONSTRAINT attempts_state_check
  CHECK(state IN('claimed','sending','consumed','applied','blocked','paused','unconfirmed','unchanged','reconciled'));
CREATE TABLE kitsnode_autobid_execution.reconciliations (
  operation_id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL UNIQUE REFERENCES kitsnode_autobid_execution.attempts(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,session_id uuid NOT NULL,
  prior_state text NOT NULL CHECK(prior_state IN('unconfirmed','paused')),
  prior_reason text,
  context_fingerprint text NOT NULL CHECK(context_fingerprint ~ '^[0-9a-f]{64}$'),
  binding jsonb NOT NULL CHECK(jsonb_typeof(binding)='object'),
  observed_bid integer NOT NULL CHECK(observed_bid BETWEEN 50 AND 100000 AND observed_bid%10=0),
  observed_at_ms bigint NOT NULL CHECK(observed_at_ms BETWEEN 0 AND 8640000000000000),
  source_evidence_ref text NOT NULL CHECK(length(source_evidence_ref) BETWEEN 1 AND 500),
  access_basis text NOT NULL CHECK(access_basis IN('current_delegation','independent_reconciliation')),
  authority_ref text NOT NULL CHECK(length(authority_ref) BETWEEN 1 AND 500),
  settlement_evidence_ref text NOT NULL CHECK(length(settlement_evidence_ref) BETWEEN 1 AND 500),
  original_outcome text NOT NULL DEFAULT 'unknown' CHECK(original_outcome='unknown'),
  baseline_updated boolean NOT NULL,
  control_version_after bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kitsnode_autobid_execution.reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_execution.reconciliations FROM PUBLIC,anon,authenticated,service_role;
