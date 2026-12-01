-- REVIEW ONLY; no execution authorization and no production deployment.
-- This compares existing mock configuration; it does not turn mock consent or
-- assignment into live approval, and it does not mutate the mock scope.
BEGIN;
CREATE TABLE kits_autobid_live_private.scope_link (
 rule_id uuid PRIMARY KEY REFERENCES kits_autobid_live_private.rule(id),
 scope_id uuid NOT NULL UNIQUE REFERENCES kits_autobid_schedule_private.scope(id),
 operator_id uuid NOT NULL REFERENCES auth.users(id)
);
ALTER TABLE kits_autobid_live_private.scope_link ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_live_private.scope_link FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_autobid_live_private.scope_link_matches(p_rule uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM kits_autobid_live_private.scope_link l
  JOIN kits_autobid_live_private.rule r ON r.id=l.rule_id
  JOIN kits_autobid_schedule_private.scope s ON s.id=l.scope_id
  JOIN kits_autobid_schedule_private.assignment a ON a.scope_id=s.id AND a.actor_id=l.operator_id AND a.active
  WHERE l.rule_id=p_rule AND s.active AND r.owner_id=s.owner_id AND r.connection_id=s.connection_id
    AND r.connection_revision=s.connection_revision AND r.customer_id=s.customer_id
    AND r.campaign_id=s.campaign_id AND r.group_id=s.group_id AND r.product_id=s.product_id
    AND r.max_bid=s.max_bid AND r.weekly_windows=s.windows
 )
$$;
REVOKE ALL ON FUNCTION kits_autobid_live_private.scope_link_matches(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
