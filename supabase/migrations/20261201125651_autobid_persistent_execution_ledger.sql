-- Server-only execution source. Apply after autobid-admin.sql in an explicitly
-- selected database. This file starts no timer and grants no client access.
CREATE SCHEMA IF NOT EXISTS kitsnode_autobid_execution;
REVOKE ALL ON SCHEMA kitsnode_autobid_execution FROM PUBLIC;
CREATE TABLE kitsnode_autobid_execution.gate (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO kitsnode_autobid_execution.gate(singleton) VALUES(true);
CREATE TABLE kitsnode_autobid_execution.rules (
  id uuid PRIMARY KEY,
  connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
  customer_id text NOT NULL CHECK(customer_id ~ '^[1-9][0-9]{0,15}$'),
  connection_generation uuid NOT NULL, delegation_generation uuid NOT NULL,
  admin_registry_version bigint NOT NULL CHECK(admin_registry_version>=0),
  campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
  group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
  product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
  rule_version bigint NOT NULL DEFAULT 0 CHECK(rule_version BETWEEN 0 AND 9007199254740990),
  control_version bigint NOT NULL DEFAULT 0 CHECK(control_version BETWEEN 0 AND 9007199254740990),
  min_bid integer NOT NULL CHECK(min_bid BETWEEN 50 AND 100000 AND min_bid%10=0),
  max_bid integer NOT NULL CHECK(max_bid BETWEEN min_bid AND 100000 AND max_bid%10=0),
  max_change integer NOT NULL CHECK(max_change BETWEEN 10 AND 100000 AND max_change%10=0),
  daily_budget_won bigint NOT NULL CHECK(daily_budget_won BETWEEN 0 AND 1000000000),
  windows jsonb NOT NULL CHECK(kitsnode_autobid_admin.valid_windows(windows,min_bid,max_bid)),
  confirmed_bid integer NOT NULL CHECK(confirmed_bid BETWEEN 50 AND 100000 AND confirmed_bid%10=0),
  single_writer_agreement boolean NOT NULL DEFAULT false,
  running boolean NOT NULL DEFAULT false,
  stop_reason text, stop_day date, last_clock_ms bigint,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(connection_id,product_id)
);
CREATE TABLE kitsnode_autobid_execution.spend (
  rule_id uuid PRIMARY KEY REFERENCES kitsnode_autobid_execution.rules(id),
  customer_id text NOT NULL, product_id text NOT NULL,
  connection_generation uuid NOT NULL, delegation_generation uuid NOT NULL,
  day_kst date NOT NULL, spend_won bigint NOT NULL CHECK(spend_won BETWEEN 0 AND 9007199254740991),
  observed_at_ms bigint NOT NULL CHECK(observed_at_ms BETWEEN 0 AND 8640000000000000),
  data_through_ms bigint NOT NULL CHECK(data_through_ms BETWEEN 0 AND 8640000000000000),
  CHECK(data_through_ms<=observed_at_ms)
);
CREATE TABLE kitsnode_autobid_execution.rule_approvals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),
  rule_version bigint NOT NULL,
  connection_generation uuid NOT NULL, delegation_generation uuid NOT NULL,
  settings_fingerprint text NOT NULL CHECK(settings_fingerprint ~ '^[0-9a-f]{64}$'),
  evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 500),
  terms_version text NOT NULL CHECK(length(terms_version) BETWEEN 1 AND 100),
  approved_by uuid NOT NULL REFERENCES auth.users(id), session_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT false,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  CHECK(expires_at>approved_at)
);
CREATE UNIQUE INDEX one_active_rule_approval ON kitsnode_autobid_execution.rule_approvals(rule_id) WHERE active;
CREATE TABLE kitsnode_autobid_execution.attempts (
  id uuid PRIMARY KEY, rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),
  slot_id uuid NOT NULL, slot_ms bigint NOT NULL CHECK(slot_ms>=0 AND slot_ms%600000=0),
  rule_version bigint NOT NULL, control_version bigint NOT NULL,
  customer_id text NOT NULL, product_id text NOT NULL,
  connection_generation uuid NOT NULL, delegation_generation uuid NOT NULL,
  window_start_ms bigint NOT NULL, window_end_ms bigint NOT NULL, window_max_bid integer NOT NULL,
  before_bid integer NOT NULL, proposed_bid integer,
  state text NOT NULL CHECK(state IN('claimed','sending','consumed','applied','blocked','paused','unconfirmed','unchanged')),
  reason text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
  UNIQUE(customer_id,product_id,slot_ms)
);
CREATE UNIQUE INDEX one_unresolved_target ON kitsnode_autobid_execution.attempts(customer_id,product_id)
  WHERE state IN('claimed','sending','consumed','paused','unconfirmed');
CREATE TABLE kitsnode_autobid_execution.warnings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),
  control_version bigint NOT NULL, day_kst date NOT NULL,
  reason text NOT NULL CHECK(reason='daily_budget_reached'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(rule_id,control_version)
);
CREATE TABLE kitsnode_autobid_execution.control_operations (
  operation_id uuid PRIMARY KEY, rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),
  actor_id uuid NOT NULL, session_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN('start','stop')),
  payload jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE kitsnode_autobid_execution.observations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kitsnode_autobid_execution.gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.rule_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.control_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_execution.observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_autobid_execution FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA kitsnode_autobid_execution FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA kitsnode_autobid_execution FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_autobid_execution FROM %I',role_name);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA kitsnode_autobid_execution FROM %I',role_name);
  END LOOP;
END $$;
