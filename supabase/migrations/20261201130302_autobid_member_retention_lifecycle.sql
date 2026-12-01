-- New administrator-store lifecycle only. No production apply or timer occurs.
-- Provider uncertainty/current-slot fences remain live, revoked, and visible.
CREATE TABLE kitsnode_autobid_admin.retained_archives (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reason text NOT NULL CHECK(reason IN('disconnect','withdrawal')),
 archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 retain_until timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 year'
);
CREATE INDEX retained_archives_expiry ON kitsnode_autobid_admin.retained_archives(retain_until,id);
CREATE TABLE kitsnode_autobid_admin.retained_entries (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 archive_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.retained_archives(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN('preferences','product_draft','rule','attempt','approval','operation','warning','reconciliation')),
 target_ref uuid,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=131072)
);
CREATE INDEX retained_entries_archive ON kitsnode_autobid_admin.retained_entries(archive_id,id);
CREATE TABLE kitsnode_autobid_admin.member_lifecycle_blocks (
 subject_id uuid PRIMARY KEY,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kitsnode_autobid_admin.connections ALTER COLUMN owner_id DROP NOT NULL;
ALTER TABLE kitsnode_autobid_admin.connections ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE kitsnode_autobid_admin.connections ALTER COLUMN ad_account_id DROP NOT NULL;
ALTER TABLE kitsnode_autobid_admin.connections ADD COLUMN retained_archive uuid REFERENCES kitsnode_autobid_admin.retained_archives(id) ON DELETE SET NULL;
ALTER TABLE kitsnode_autobid_admin.connections ADD COLUMN retain_until timestamptz;
CREATE INDEX connections_retained_archive ON kitsnode_autobid_admin.connections(retained_archive) WHERE retained_archive IS NOT NULL;
ALTER TABLE kitsnode_autobid_admin.connections ADD CONSTRAINT active_connection_identity CHECK(NOT active OR (owner_id IS NOT NULL AND customer_id IS NOT NULL AND ad_account_id IS NOT NULL AND retained_archive IS NULL));
ALTER TABLE kitsnode_autobid_admin.retained_archives ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.retained_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.member_lifecycle_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION kitsnode_autobid_admin.prevent_blocked_member_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.owner_id IS NOT NULL AND (EXISTS(SELECT 1 FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=NEW.owner_id)
 OR EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=NEW.owner_id))
 AND (NEW.active OR NEW.read_allowed OR NEW.configure_allowed OR NEW.write_allowed) THEN RAISE EXCEPTION 'member_lifecycle_pending' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER member_lifecycle_connection_gate BEFORE INSERT OR UPDATE ON kitsnode_autobid_admin.connections FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.prevent_blocked_member_connection();

CREATE FUNCTION kitsnode_autobid_admin.retain_connection(p_connection uuid,p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='15s' AS $$
DECLARE c kitsnode_autobid_admin.connections%rowtype; archive uuid; refs jsonb:='{}'::jsonb; target text;
BEGIN
 IF p_reason NOT IN('disconnect','withdrawal') THEN RAISE EXCEPTION 'invalid_lifecycle_reason'; END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_found'; END IF;
 IF c.retained_archive IS NOT NULL AND c.owner_id IS NULL AND NOT c.active THEN RETURN 'retained'; END IF;
 UPDATE kitsnode_autobid_admin.connections SET active=false,read_allowed=false,configure_allowed=false,write_allowed=false,
   revision=revision+CASE WHEN active OR read_allowed OR configure_allowed OR write_allowed THEN 1 ELSE 0 END,
   connection_generation=CASE WHEN active OR read_allowed OR configure_allowed OR write_allowed THEN gen_random_uuid() ELSE connection_generation END,
   delegation_generation=CASE WHEN active OR read_allowed OR configure_allowed OR write_allowed THEN gen_random_uuid() ELSE delegation_generation END,
   updated_at=clock_timestamp() WHERE id=p_connection;
 PERFORM id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection ORDER BY id FOR UPDATE;
 UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+CASE WHEN running THEN 1 ELSE 0 END,stop_reason='member_lifecycle_revoked',updated_at=clock_timestamp() WHERE connection_id=p_connection;
 UPDATE kitsnode_autobid_execution.rule_approvals SET active=false WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 UPDATE kitsnode_autobid_execution.attempts SET state='blocked',reason='member_lifecycle_revoked',finished_at=clock_timestamp() WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection) AND state='claimed';
 -- Keep both uncertain-send and same-slot settled fences across reconnection.
 IF EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection)
   AND (state IN('sending','consumed','paused','unconfirmed') OR slot_ms>=floor(extract(epoch FROM clock_timestamp())*1000/600000)*600000)) THEN RETURN 'pending'; END IF;
 archive:=gen_random_uuid();
 INSERT INTO kitsnode_autobid_admin.retained_archives(id,reason) VALUES(archive,p_reason);
 FOR target IN SELECT product_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=p_connection
 UNION SELECT product_id FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=p_connection
 UNION SELECT product_id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection LOOP
   refs:=refs||jsonb_build_object(target,gen_random_uuid());
 END LOOP;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,payload)
 SELECT archive,'preferences',jsonb_build_object('revision',revision,'value',preferences-'notes','updatedAt',updated_at) FROM kitsnode_autobid_admin.preferences WHERE connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
 SELECT archive,'product_draft',(refs->>product_id)::uuid,jsonb_build_object('revision',revision,'settings',settings,'updatedAt',updated_at) FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
 SELECT archive,'rule',(refs->>product_id)::uuid,jsonb_build_object('version',rule_version,'controlVersion',control_version,'minBid',min_bid,'maxBid',max_bid,'maxChange',max_change,'dailyBudgetWon',daily_budget_won,'windows',windows,'confirmedBid',confirmed_bid,'updatedAt',updated_at)
 FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
 SELECT archive,'attempt',(refs->>r.product_id)::uuid,jsonb_build_object('state',a.state,'beforeBid',a.before_bid,'proposedBid',a.proposed_bid,'slotMs',a.slot_ms,'windowMaxBid',a.window_max_bid,'createdAt',a.created_at,'finishedAt',a.finished_at)
 FROM kitsnode_autobid_execution.attempts a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
 SELECT archive,'approval',(refs->>r.product_id)::uuid,jsonb_build_object('version',a.rule_version,'approvedAt',a.approved_at,'expiresAt',a.expires_at)
 FROM kitsnode_autobid_execution.rule_approvals a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,payload)
 SELECT archive,'operation',jsonb_build_object('action',kind,'createdAt',created_at,'revision',result->'revision') FROM kitsnode_autobid_admin.operations WHERE connection_id=p_connection;
 INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
 SELECT archive,'warning',(refs->>r.product_id)::uuid,jsonb_build_object('day',w.day_kst,'createdAt',w.created_at)
 FROM kitsnode_autobid_execution.warnings w JOIN kitsnode_autobid_execution.rules r ON r.id=w.rule_id WHERE r.connection_id=p_connection;
 IF to_regclass('kitsnode_autobid_execution.reconciliations') IS NOT NULL THEN
   EXECUTE 'INSERT INTO kitsnode_autobid_admin.retained_entries(archive_id,kind,target_ref,payload)
     SELECT $1,''reconciliation'',($3->>r.product_id)::uuid,jsonb_build_object(''priorState'',a.prior_state,''observedBid'',a.observed_bid,''observedAtMs'',a.observed_at_ms,''originalOutcome'',a.original_outcome,''baselineUpdated'',a.baseline_updated,''createdAt'',a.created_at)
     FROM kitsnode_autobid_execution.reconciliations a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=$2'
     USING archive,p_connection,refs;
 END IF;
 DELETE FROM kitsnode_autobid_execution.control_operations WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 DELETE FROM kitsnode_autobid_execution.warnings WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 DELETE FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 DELETE FROM kitsnode_autobid_execution.spend WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 DELETE FROM kitsnode_autobid_execution.attempts WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection);
 DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=p_connection;
 DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=p_connection;
 DELETE FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=p_connection;
 DELETE FROM kitsnode_autobid_admin.preferences WHERE connection_id=p_connection;
 DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=p_connection AND (kind<>'disconnect' OR actor_id=c.owner_id);
 UPDATE kitsnode_autobid_admin.connections SET owner_id=NULL,customer_id=NULL,ad_account_id=NULL,evidence_ref='retained',terms_version='retained',delegation_scope='retained',delegation_expires_at=clock_timestamp(),retained_archive=archive,
   retain_until=(SELECT a.retain_until FROM kitsnode_autobid_admin.retained_archives a WHERE a.id=archive) WHERE id=p_connection;
 RETURN 'retained';
END $$;

CREATE FUNCTION kitsnode_autobid_admin.prepare_member_retention(p_subject uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='30s' AS $$
DECLARE connection record; result text; pending boolean:=false;
BEGIN
 IF p_subject IS NULL THEN RAISE EXCEPTION 'invalid_subject'; END IF;
 PERFORM singleton FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE;
 PERFORM subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id FOR SHARE;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=p_subject) THEN RETURN 'admin_protected'; END IF;
 IF EXISTS(SELECT 1 FROM kitsnode_autobid_admin.operations o JOIN kitsnode_autobid_admin.connections c ON c.id=o.connection_id WHERE o.actor_id=p_subject AND c.owner_id IS DISTINCT FROM p_subject)
 OR EXISTS(SELECT 1 FROM kitsnode_autobid_execution.rule_approvals a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id JOIN kitsnode_autobid_admin.connections c ON c.id=r.connection_id WHERE a.approved_by=p_subject AND c.owner_id IS DISTINCT FROM p_subject) THEN RETURN 'protected_reference'; END IF;
 INSERT INTO kitsnode_autobid_admin.member_lifecycle_blocks(subject_id) VALUES(p_subject) ON CONFLICT DO NOTHING;
 FOR connection IN SELECT id FROM kitsnode_autobid_admin.connections WHERE owner_id=p_subject ORDER BY id LOOP
   result:=kitsnode_autobid_admin.retain_connection(connection.id,'withdrawal');
   IF result='pending' THEN pending:=true; END IF;
 END LOOP;
 DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=p_subject;
 IF pending THEN RETURN 'pending'; END IF;
 RETURN 'retained';
END $$;

CREATE FUNCTION kitsnode_autobid_admin.before_auth_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE result text;
BEGIN
 IF OLD.raw_app_meta_data->>'role'='admin' OR OLD.raw_app_meta_data->'admin'='true'::jsonb OR (jsonb_typeof(OLD.raw_app_meta_data->'roles')='array' AND OLD.raw_app_meta_data->'roles' @> '["admin"]'::jsonb) THEN RAISE EXCEPTION 'admin_protected' USING ERRCODE='42501'; END IF;
 result:=kitsnode_autobid_admin.prepare_member_retention(OLD.id);
 IF result<>'retained' THEN RAISE EXCEPTION 'autobid_lifecycle_blocked' USING ERRCODE='42501'; END IF;
 DELETE FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=OLD.id;
 RETURN OLD;
END $$;
CREATE TRIGGER autobid_retention_before_auth_delete BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.before_auth_delete();

-- Wrap the actual existing RPC before its generic FK protection scan. The old
-- implementation remains callable only by the owner, never through the API.
DO $$ BEGIN
 IF to_regprocedure('public.kits_customer_withdraw_direct(uuid,uuid[])') IS NOT NULL THEN
   ALTER FUNCTION public.kits_customer_withdraw_direct(uuid,uuid[]) RENAME TO kits_customer_withdraw_before_autobid_retention;
   REVOKE ALL ON FUNCTION public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
 END IF;
END $$;
CREATE FUNCTION public.kits_customer_withdraw_direct(p_subject uuid,p_operator_ids uuid[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='30s' AS $$
DECLARE metadata jsonb; result text;
BEGIN
 IF p_subject IS NULL OR p_operator_ids IS NULL OR cardinality(p_operator_ids)=0 OR array_position(p_operator_ids,NULL) IS NOT NULL THEN RETURN 'configuration_unavailable'; END IF;
 PERFORM singleton FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE;
 PERFORM subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id FOR SHARE;
 IF p_subject=ANY(p_operator_ids) OR EXISTS(SELECT 1 FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=p_subject) THEN RETURN 'admin_protected'; END IF;
 SELECT raw_app_meta_data INTO metadata FROM auth.users WHERE id=p_subject FOR UPDATE;
 IF NOT FOUND THEN RETURN 'not_found'; END IF;
 IF metadata->>'role'='admin' OR metadata->'admin'='true'::jsonb OR (jsonb_typeof(metadata->'roles')='array' AND metadata->'roles' @> '["admin"]'::jsonb) THEN RETURN 'admin_protected'; END IF;
 BEGIN
   result:=kitsnode_autobid_admin.prepare_member_retention(p_subject);
   IF result IN('pending','protected_reference','admin_protected') THEN RETURN CASE WHEN result='admin_protected' THEN result ELSE 'protected_reference' END; END IF;
   IF to_regprocedure('public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])') IS NULL THEN RAISE EXCEPTION 'existing_withdrawal_rpc_required'; END IF;
   result:=public.kits_customer_withdraw_before_autobid_retention(p_subject,p_operator_ids);
   IF result<>'complete' THEN RAISE EXCEPTION 'existing_withdrawal_rejected' USING ERRCODE='K0002'; END IF;
   DELETE FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=p_subject;
   RETURN result;
 EXCEPTION WHEN SQLSTATE 'K0002' THEN RETURN result;
 END;
END $$;
REVOKE ALL ON FUNCTION public.kits_customer_withdraw_direct(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.kits_customer_withdraw_direct(uuid,uuid[]) TO service_role;

CREATE FUNCTION kitsnode_autobid_admin.purge_expired_retention() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='30s' AS $$
DECLARE archive record; removed integer:=0;
BEGIN
 FOR archive IN SELECT id FROM kitsnode_autobid_admin.retained_archives WHERE retain_until<=clock_timestamp() ORDER BY retain_until,id LIMIT 1000 FOR UPDATE SKIP LOCKED LOOP
   -- Only settled, deidentified skeletons can be removed; unresolved targets
   -- never enter this archive and retain their live no-replay fences.
   DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id IN(SELECT id FROM kitsnode_autobid_admin.connections WHERE retained_archive=archive.id AND owner_id IS NULL AND NOT active);
   DELETE FROM kitsnode_autobid_admin.connections WHERE retained_archive=archive.id AND owner_id IS NULL AND NOT active;
   DELETE FROM kitsnode_autobid_admin.retained_archives WHERE id=archive.id;
   removed:=removed+1;
 END LOOP;
 RETURN removed;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA kitsnode_autobid_admin FROM PUBLIC,anon,authenticated,service_role;
