-- Candidate only. No runtime grants, schedules, or operating policies are installed here.
CREATE SCHEMA kitsnode_retention_private;
REVOKE ALL ON SCHEMA kitsnode_retention_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE kitsnode_retention_private.policy (
 policy_id uuid PRIMARY KEY,
 kind text NOT NULL CHECK (kind IN ('diagnosis_summary','ad_item_performance')),
 legal_basis text NOT NULL CHECK (length(btrim(legal_basis)) BETWEEN 3 AND 300),
 calculation_rule text NOT NULL CHECK (length(btrim(calculation_rule)) BETWEEN 3 AND 300),
 approved_at timestamptz NOT NULL,
 UNIQUE (policy_id, kind)
);
-- The reviewed plan is required even when there is nothing lawful to retain.
CREATE TABLE kitsnode_retention_private.withdrawal_plan (
 subject_id uuid PRIMARY KEY,
 case_id uuid UNIQUE NOT NULL,
 reviewed_at timestamptz NOT NULL,
 classification_complete boolean NOT NULL
);
CREATE TABLE kitsnode_retention_private.reviewed_record (
 case_id uuid NOT NULL REFERENCES kitsnode_retention_private.withdrawal_plan(case_id) ON DELETE CASCADE,
 record_id uuid NOT NULL,
 policy_id uuid NOT NULL,
 kind text NOT NULL,
 source_kind text NOT NULL CHECK (source_kind='first_party'),
 anchor_day date NOT NULL,
 reviewed_expires_at timestamptz NOT NULL CHECK (isfinite(reviewed_expires_at) AND reviewed_expires_at > (anchor_day::timestamp AT TIME ZONE 'Asia/Seoul')),
 opaque_item_ref uuid,
 impressions bigint CHECK(impressions >= 0),
 clicks bigint CHECK(clicks >= 0),
 ad_spend_krw bigint CHECK(ad_spend_krw >= 0),
 diagnosis_score numeric(8,2) CHECK(diagnosis_score BETWEEN 0 AND 100),
 PRIMARY KEY(case_id,record_id),
 FOREIGN KEY (policy_id,kind) REFERENCES kitsnode_retention_private.policy(policy_id,kind),
 CHECK (
  (kind='ad_item_performance' AND opaque_item_ref IS NOT NULL AND impressions IS NOT NULL AND clicks IS NOT NULL AND ad_spend_krw IS NOT NULL AND clicks <= impressions AND diagnosis_score IS NULL)
  OR (kind='diagnosis_summary' AND opaque_item_ref IS NULL AND impressions IS NULL AND clicks IS NULL AND ad_spend_krw IS NULL AND diagnosis_score IS NOT NULL)
 )
);
CREATE TABLE kitsnode_retention_private.archive (
 case_id uuid NOT NULL,
 record_id uuid NOT NULL,
 policy_id uuid NOT NULL,
 kind text NOT NULL,
 legal_basis text NOT NULL,
 expires_at timestamptz NOT NULL,
 anchor_day date NOT NULL,
 opaque_item_ref uuid,
 impressions bigint,
 clicks bigint,
 ad_spend_krw bigint,
 diagnosis_score numeric(8,2),
 PRIMARY KEY(case_id,record_id)
);
CREATE INDEX expiry ON kitsnode_retention_private.archive(expires_at);
ALTER TABLE kitsnode_retention_private.policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_retention_private.withdrawal_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_retention_private.reviewed_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_retention_private.archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_retention_private FROM PUBLIC, anon, authenticated, service_role;

-- Run the prepared archive and the current account cleanup in the same transaction.
-- A pre-existing caller must not send arbitrary archived payloads or choose their deadlines.
CREATE FUNCTION kitsnode_retention_private.finalize_withdrawal(subject uuid, operator_ids uuid[])
RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE plan kitsnode_retention_private.withdrawal_plan%ROWTYPE;
        decision text;
        seen_at timestamptz := statement_timestamp();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=subject FOR UPDATE) THEN RETURN 'not_found'; END IF;
 SELECT * INTO plan FROM kitsnode_retention_private.withdrawal_plan w
 WHERE w.subject_id=subject FOR UPDATE;
 IF NOT FOUND OR plan.classification_complete IS NOT TRUE
   OR plan.reviewed_at > seen_at OR plan.reviewed_at < seen_at - interval '15 minutes'
 THEN RETURN 'retention_review_required'; END IF;
 INSERT INTO kitsnode_retention_private.archive
 SELECT r.case_id,r.record_id,r.policy_id,r.kind,p.legal_basis,r.reviewed_expires_at,r.anchor_day,
        r.opaque_item_ref,r.impressions,r.clicks,r.ad_spend_krw,r.diagnosis_score
 FROM kitsnode_retention_private.reviewed_record r
 JOIN kitsnode_retention_private.policy p USING(policy_id,kind)
 WHERE r.case_id=plan.case_id AND p.approved_at<=plan.reviewed_at AND r.reviewed_expires_at>seen_at;
 -- Refuse the whole withdrawal if the reviewed set includes any not-yet-approved policy.
 IF EXISTS (SELECT 1 FROM kitsnode_retention_private.reviewed_record r JOIN kitsnode_retention_private.policy p USING(policy_id,kind)
 WHERE r.case_id=plan.case_id AND (p.approved_at>plan.reviewed_at OR r.anchor_day>(seen_at AT TIME ZONE 'Asia/Seoul')::date)) THEN
  RAISE EXCEPTION 'retention_policy_invalid';
 END IF;
 decision := public.kits_customer_withdraw_direct(subject,operator_ids);
 -- Raising rolls back the archive on a protected or uncertain cleanup; no partial retention.
 IF decision<>'complete' OR decision IS NULL THEN RAISE EXCEPTION 'withdrawal_not_completed: %', decision; END IF;
 DELETE FROM kitsnode_retention_private.withdrawal_plan WHERE subject_id=subject AND case_id=plan.case_id;
 RETURN decision;
END $$;

-- For a future dedicated expiry job; not callable by ordinary app roles.
CREATE FUNCTION kitsnode_retention_private.purge_expired()
RETURNS bigint LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE affected bigint;
BEGIN
 DELETE FROM kitsnode_retention_private.archive WHERE expires_at<=statement_timestamp();
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kitsnode_retention_private FROM PUBLIC, anon, authenticated, service_role;
