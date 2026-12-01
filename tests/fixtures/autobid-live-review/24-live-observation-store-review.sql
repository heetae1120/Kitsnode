-- ISOLATED REVIEW ONLY. Do not apply in production. This service-only function
-- binds and orders observations; it CANNOT prove their Naver provenance. The
-- caller must be an independently reviewed read-only provider adapter.
BEGIN;
CREATE FUNCTION kits_autobid_live_candidate.store_observed_bid(
 p_rule uuid,p_revision bigint,p_control_generation bigint,p_rule_generation bigint,p_connection uuid,p_connection_revision bigint,
 p_customer text,p_campaign text,p_group text,p_product text,p_bid integer,p_observed_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r kits_autobid_live_candidate.rule%rowtype;
BEGIN
 IF p_rule IS NULL OR p_revision IS NULL OR p_control_generation IS NULL OR p_rule_generation IS NULL OR p_connection IS NULL OR p_connection_revision IS NULL OR p_customer IS NULL OR p_campaign IS NULL OR p_group IS NULL OR p_product IS NULL OR p_bid IS NULL OR p_observed_at IS NULL OR p_bid NOT BETWEEN 50 AND 100000 OR p_bid%10<>0 OR p_observed_at>clock_timestamp() OR p_observed_at<clock_timestamp()-interval '30 seconds' THEN RETURN false;END IF;
 -- guard obtains control, owner, connection, assignment, live consent and
 -- rule locks in the same order as reserve/consume. Recheck time under locks.
 IF NOT kits_autobid_live_candidate.guard(p_rule,p_revision) THEN RETURN false;END IF;
 SELECT * INTO r FROM kits_autobid_live_candidate.rule WHERE id=p_rule;
 IF (SELECT generation FROM kits_autobid_live_candidate.control WHERE id) IS DISTINCT FROM p_control_generation OR r.generation IS DISTINCT FROM p_rule_generation OR r.connection_id IS DISTINCT FROM p_connection OR r.connection_revision IS DISTINCT FROM p_connection_revision OR r.customer_id IS DISTINCT FROM p_customer OR r.campaign_id IS DISTINCT FROM p_campaign OR r.group_id IS DISTINCT FROM p_group OR r.product_id IS DISTINCT FROM p_product OR p_observed_at>clock_timestamp() OR p_observed_at<clock_timestamp()-interval '30 seconds' OR NOT EXISTS(SELECT 1 FROM kits_autobid_live_candidate.live_authorization WHERE rule_id=p_rule AND single_writer_agreement) THEN RETURN false;END IF;
 INSERT INTO kits_autobid_live_candidate.observed_bid(rule_id,connection_id,connection_revision,customer_id,product_id,rule_revision,control_generation,rule_generation,campaign_id,group_id,bid,observed_at)
 VALUES(p_rule,p_connection,p_connection_revision,p_customer,p_product,p_revision,p_control_generation,p_rule_generation,p_campaign,p_group,p_bid,p_observed_at)
 ON CONFLICT(rule_id) DO UPDATE SET connection_id=excluded.connection_id,connection_revision=excluded.connection_revision,customer_id=excluded.customer_id,product_id=excluded.product_id,rule_revision=excluded.rule_revision,control_generation=excluded.control_generation,rule_generation=excluded.rule_generation,campaign_id=excluded.campaign_id,group_id=excluded.group_id,bid=excluded.bid,observed_at=excluded.observed_at
 WHERE kits_autobid_live_candidate.observed_bid.observed_at<excluded.observed_at;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_live_candidate.store_observed_bid(uuid,bigint,bigint,bigint,uuid,bigint,text,text,text,text,integer,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kits_autobid_live_candidate.store_observed_bid(uuid,bigint,bigint,bigint,uuid,bigint,text,text,text,text,integer,timestamptz) TO service_role;
COMMIT;
