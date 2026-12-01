-- Isolated review only. The user approved one-year pseudonymous retention on
-- disconnect/withdrawal; actual provider execution history is NOT wired here.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
-- No product/connection/account/customer/admin/session/generation/operation ID.
-- Settings combinations can still be identifying in small populations.
CREATE TABLE kits_product_draft_review.retained_draft(
 archive_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 settings jsonb NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE INDEX retained_draft_expiry_idx ON kits_product_draft_review.retained_draft(expires_at,archive_id);
ALTER TABLE kits_product_draft_review.retained_draft ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_product_draft_review.retained_draft FROM PUBLIC,anon,authenticated,service_role;
-- Settings are strictly numeric/no free-text. Explicit field construction avoids
-- carrying unknown future fields into archives. All versions is a fixture
-- implementation choice, not a confirmed product decision.
CREATE FUNCTION kits_product_draft_review.minimal_settings(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF NOT coalesce(kits_product_draft_review.valid_settings(p),false) THEN RAISE EXCEPTION 'invalid_source'; END IF;
 RETURN jsonb_build_object('minBid',p->'minBid','maxBid',p->'maxBid','maxChange',p->'maxChange','windows',p->'windows','dailyBudget',p->'dailyBudget');
END $$;
REVOKE ALL ON FUNCTION kits_product_draft_review.minimal_settings(jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_product_draft_review.retain_on_disconnect() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE deadline timestamptz; d record;
BEGIN
 deadline:=kits_advertiser_request_review.retention_deadline(clock_timestamp());
 -- Save follows the same connection-before-draft lock order. NOWAIT prevents a
 -- hidden wait on rogue writers; any failure aborts the entire unlink/withdrawal.
 PERFORM 1 FROM kits_product_draft_review.draft WHERE connection_id=OLD.id ORDER BY product_id FOR UPDATE NOWAIT;
 PERFORM 1 FROM kits_product_draft_review.event WHERE connection_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 INSERT INTO kits_product_draft_review.retained_draft(revision,settings,expires_at)
 SELECT saved_revision,kits_product_draft_review.minimal_settings(settings),deadline FROM kits_product_draft_review.event WHERE connection_id=OLD.id;
 FOR d IN SELECT * FROM kits_product_draft_review.draft WHERE connection_id=OLD.id LOOP
  IF NOT EXISTS(SELECT 1 FROM kits_product_draft_review.event e WHERE e.connection_id=OLD.id AND e.product_id=d.product_id AND e.generation=d.generation AND e.saved_revision=d.revision AND e.settings=d.settings) THEN
   INSERT INTO kits_product_draft_review.retained_draft(revision,settings,expires_at) VALUES(d.revision,kits_product_draft_review.minimal_settings(d.settings),deadline);
  END IF;
 END LOOP;
 DELETE FROM kits_product_draft_review.event WHERE connection_id=OLD.id;
 DELETE FROM kits_product_draft_review.draft WHERE connection_id=OLD.id;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION kits_product_draft_review.retain_on_disconnect() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER product_draft_retain_on_unlink BEFORE UPDATE OF status ON kitsnode_ads_private.connections FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM 'disconnected' AND NEW.status='disconnected') EXECUTE FUNCTION kits_product_draft_review.retain_on_disconnect();
CREATE TRIGGER product_draft_retain_on_delete BEFORE DELETE ON kitsnode_ads_private.connections FOR EACH ROW EXECUTE FUNCTION kits_product_draft_review.retain_on_disconnect();
-- No service grant or operational schedule; NOWAIT must report locked expired
-- data rather than silently claiming the backlog was fully purged.
CREATE FUNCTION kits_product_draft_review.purge_expired(p_limit integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE deleted integer; cutoff timestamptz:=clock_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'invalid_limit'; END IF;
 WITH due AS (SELECT archive_id FROM kits_product_draft_review.retained_draft WHERE expires_at<=cutoff ORDER BY expires_at,archive_id FOR UPDATE NOWAIT LIMIT p_limit)
 DELETE FROM kits_product_draft_review.retained_draft r USING due WHERE r.archive_id=due.archive_id;
 GET DIAGNOSTICS deleted=ROW_COUNT;RETURN deleted;
END $$;
REVOKE ALL ON FUNCTION kits_product_draft_review.purge_expired(integer) FROM PUBLIC,anon,authenticated,service_role;
