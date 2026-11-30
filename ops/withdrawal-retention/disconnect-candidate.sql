-- Staged SQL only. Run in isolation; verify worker/cache/permission-loss cutover first.
CREATE FUNCTION kitsnode_retention_private.purge_ad_connection(p_subject uuid,p_connection uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE account_ref text;
BEGIN
 IF p_subject IS NULL OR p_connection IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_subject::text,0));
 SELECT c.ad_account_id::text INTO account_ref FROM kitsnode_ads_private.connections c
 WHERE c.id=p_connection AND c.user_id=p_subject FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Authorization evidence for another active connection and cross-connection jobs are not ours to erase.
 IF EXISTS(SELECT 1 FROM kitsnode_ads_private.connections c
     WHERE c.user_id=p_subject AND c.id<>p_connection AND c.ad_account_id::text=account_ref AND c.status<>'disconnected')
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.ownership_evidence e WHERE e.connection_id=p_connection
     AND e.user_id IS NOT NULL AND e.user_id<>p_subject)
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.manual_invite_requests i WHERE i.connection_id=p_connection AND i.user_id<>p_subject)
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.attempts a JOIN kitsnode_ads_private.rules r ON r.id=a.rule_id
     WHERE r.connection_id=p_connection AND a.owner_id IS DISTINCT FROM p_subject)
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.shadow_schedule_claims q
     JOIN kitsnode_ads_private.shopping_shadow_rules r ON q.rule_id=r.id
     WHERE (q.connection_id=p_connection OR r.connection_id=p_connection) AND q.connection_id IS DISTINCT FROM r.connection_id)
 OR EXISTS(SELECT 1 FROM kitsnode_ads_private.shadow_schedule_claims q
     JOIN kitsnode_ads_private.shopping_shadow_history h ON q.entry_id=h.id
     JOIN kitsnode_ads_private.shopping_shadow_rules r ON h.rule_id=r.id
     WHERE (q.connection_id=p_connection OR r.connection_id=p_connection) AND q.connection_id IS DISTINCT FROM r.connection_id)
 THEN RAISE EXCEPTION 'ad_disconnect_shared_reference'; END IF;
 DELETE FROM kitsnode_ads_private.manual_invite_requests WHERE connection_id=p_connection AND user_id=p_subject;
 DELETE FROM kitsnode_ads_private.invite_consent_candidate WHERE user_id=p_subject AND ad_account_id::text=account_ref;
 DELETE FROM kitsnode_ads_private.attempt_events e USING kitsnode_ads_private.attempts a,kitsnode_ads_private.rules r
 WHERE e.attempt_id=a.id AND a.rule_id=r.id AND r.connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.attempts a USING kitsnode_ads_private.rules r WHERE a.rule_id=r.id AND r.connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.shadow_schedule_claims WHERE connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.shopping_shadow_history h USING kitsnode_ads_private.shopping_shadow_rules r
 WHERE h.rule_id=r.id AND r.connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.shopping_shadow_rules WHERE connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.master_report_cooldowns WHERE connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.ownership_evidence WHERE connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.rules WHERE connection_id=p_connection;
 DELETE FROM kitsnode_ads_private.connections WHERE id=p_connection AND user_id=p_subject;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION kitsnode_retention_private.purge_ad_connection(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
