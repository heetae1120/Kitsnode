-- Isolated review only, never a production migration. Real consent remains denied.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
-- Archive has no owner, connection, account, actor, session or operation ID and
-- contains no free text. The new random ID does not map back to source records.
-- Time/amount combinations may still be identifying in small populations.
-- Active-only generation binds a read/save to one connection lifecycle. It
-- is removed on unlink/withdrawal and cannot correlate the retained archive.
CREATE TABLE kits_advertiser_request_review.connection_generation(
 connection_id uuid PRIMARY KEY REFERENCES kitsnode_ads_private.connections(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL, connection_revision bigint NOT NULL,
 generation uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
ALTER TABLE kits_advertiser_request_review.connection_generation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_advertiser_request_review.connection_generation FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE kits_advertiser_request_review.retained_request(
 archive_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 requested jsonb NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE INDEX retained_request_expiry_idx ON kits_advertiser_request_review.retained_request(expires_at,archive_id);
ALTER TABLE kits_advertiser_request_review.retained_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_advertiser_request_review.retained_request FROM PUBLIC,anon,authenticated,service_role;
-- Calendar year from the UTC processing timestamp; 29 Feb becomes 28 Feb in
-- the next non-leap year. The caller must ensure unlink transactions finish
-- promptly: a trigger cannot know the future commit timestamp.
CREATE FUNCTION kits_advertiser_request_review.retention_deadline(p_time timestamptz) RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT ((p_time AT TIME ZONE 'UTC') + INTERVAL '1 year') AT TIME ZONE 'UTC'
$$;
-- Retain allowlisted numeric schedule/amount fields only, never notes.
CREATE FUNCTION kits_advertiser_request_review.minimal_request(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF NOT coalesce(kits_advertiser_request_review.valid_preferences(p),false) THEN RAISE EXCEPTION 'invalid_source'; END IF;
 RETURN jsonb_build_object('days',p->'days','startMinute',p->'startMinute','endMinute',p->'endMinute','minBid',p->'minBid','maxBid',p->'maxBid','dailyBudget',p->'dailyBudget');
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_request_review.retention_deadline(timestamptz),kits_advertiser_request_review.minimal_request(jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION kits_advertiser_request_review.retain_on_disconnect() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE p kits_advertiser_request_review.preference%rowtype; deadline timestamptz;
BEGIN
 deadline:=kits_advertiser_request_review.retention_deadline(clock_timestamp());
 -- The current caller already holds the connection row. Save takes the same
 -- connection lock first; unexpected direct writers cannot be waited on forever.
 SELECT * INTO p FROM kits_advertiser_request_review.preference WHERE connection_id=OLD.id FOR UPDATE NOWAIT;
 PERFORM 1 FROM kits_advertiser_request_review.operation WHERE connection_id=OLD.id ORDER BY id FOR UPDATE NOWAIT;
 -- Preserve each recorded revision, with new unrelated IDs and only the
 -- explicitly allowed fields. Reject invalid source instead of silent loss.
 INSERT INTO kits_advertiser_request_review.retained_request(revision,requested,expires_at)
 SELECT saved_revision,kits_advertiser_request_review.minimal_request(preferences),deadline FROM kits_advertiser_request_review.operation WHERE connection_id=OLD.id;
 IF p.connection_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM kits_advertiser_request_review.operation WHERE connection_id=OLD.id AND saved_revision=p.revision AND preferences=p.preferences) THEN
  INSERT INTO kits_advertiser_request_review.retained_request(revision,requested,expires_at) VALUES(p.revision,kits_advertiser_request_review.minimal_request(p.preferences),deadline);
 END IF;
 DELETE FROM kits_advertiser_request_review.operation WHERE connection_id=OLD.id;
 DELETE FROM kits_advertiser_request_review.preference WHERE connection_id=OLD.id;
 DELETE FROM kits_advertiser_request_review.connection_generation WHERE connection_id=OLD.id;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_request_review.retain_on_disconnect() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER request_retain_on_unlink BEFORE UPDATE OF status ON kitsnode_ads_private.connections FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM 'disconnected' AND NEW.status='disconnected') EXECUTE FUNCTION kits_advertiser_request_review.retain_on_disconnect();
CREATE TRIGGER request_retain_on_delete BEFORE DELETE ON kitsnode_ads_private.connections FOR EACH ROW EXECUTE FUNCTION kits_advertiser_request_review.retain_on_disconnect();
-- No scheduling or service grant is installed. A separately authenticated
-- scheduled worker must call repeatedly and monitor failures/backlog; NOWAIT
-- fails visibly if an expired archive is locked instead of silently skipping.
CREATE FUNCTION kits_advertiser_request_review.purge_expired(p_limit integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE deleted integer; cutoff timestamptz:=clock_timestamp();
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'invalid_limit'; END IF;
 WITH due AS (SELECT archive_id FROM kits_advertiser_request_review.retained_request WHERE expires_at<=cutoff ORDER BY expires_at,archive_id FOR UPDATE NOWAIT LIMIT p_limit)
 DELETE FROM kits_advertiser_request_review.retained_request r USING due WHERE r.archive_id=due.archive_id;
 GET DIAGNOSTICS deleted=ROW_COUNT; RETURN deleted;
END $$;
REVOKE ALL ON FUNCTION kits_advertiser_request_review.purge_expired(integer) FROM PUBLIC,anon,authenticated,service_role;

-- The v1 RPCs remain revoked. A future server must use a generation-aware
-- contract; a previously returned operation ID/revision alone is insufficient.
CREATE FUNCTION public.kits_advertiser_request_read_generation_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE c kitsnode_ads_private.connections%rowtype; g kits_advertiser_request_review.connection_generation%rowtype; result jsonb;
BEGIN
 IF NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_scope; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO g FROM kits_advertiser_request_review.connection_generation WHERE connection_id=p_scope FOR UPDATE NOWAIT;
 IF NOT FOUND THEN
  -- Existing data with unknown provenance needs reviewed migration, not an
  -- implicit association to whichever customer currently owns the connection.
  IF EXISTS(SELECT 1 FROM kits_advertiser_request_review.preference WHERE connection_id=p_scope) OR EXISTS(SELECT 1 FROM kits_advertiser_request_review.operation WHERE connection_id=p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
  INSERT INTO kits_advertiser_request_review.connection_generation(connection_id,owner_id,connection_revision) VALUES(p_scope,c.user_id,c.revision) RETURNING * INTO g;
 END IF;
 IF g.owner_id<>c.user_id OR g.connection_revision<>c.revision THEN RETURN jsonb_build_object('ok',false); END IF;
 result:=public.kits_advertiser_request_read_candidate(p_actor,p_session,p_operators,p_scope);
 IF result->'ok' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'authorization_changed' USING ERRCODE='K0002'; END IF;
 RETURN result||jsonb_build_object('generation',g.generation);
EXCEPTION WHEN lock_not_available OR unique_violation OR foreign_key_violation OR SQLSTATE 'K0002' THEN RETURN jsonb_build_object('ok',false);
END $$;
CREATE FUNCTION public.kits_advertiser_request_save_generation_candidate(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid,p_generation uuid,p_operation uuid,p_revision bigint,p_preferences jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='100ms' AS $$
DECLARE c kitsnode_ads_private.connections%rowtype; g kits_advertiser_request_review.connection_generation%rowtype;
BEGIN
 IF p_generation IS NULL OR NOT kits_advertiser_request_review.authorize(p_actor,p_session,p_operators,p_scope) THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=p_scope; IF NOT FOUND THEN RETURN jsonb_build_object('ok',false); END IF;
 SELECT * INTO g FROM kits_advertiser_request_review.connection_generation WHERE connection_id=p_scope FOR SHARE NOWAIT;
 IF NOT FOUND OR g.generation<>p_generation OR g.owner_id<>c.user_id OR g.connection_revision<>c.revision THEN RETURN jsonb_build_object('ok',false); END IF;
 RETURN public.kits_advertiser_request_save_candidate(p_actor,p_session,p_operators,p_scope,p_operation,p_revision,p_preferences);
EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('ok',false);
END $$;
REVOKE ALL ON FUNCTION public.kits_advertiser_request_read_generation_candidate(uuid,uuid,uuid[],uuid),public.kits_advertiser_request_save_generation_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
