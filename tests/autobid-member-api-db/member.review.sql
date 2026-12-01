DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
-- Separate owner authority; never substitutes an operator identity. Proof from
-- the latest management event must still match the exact current target.
CREATE FUNCTION kits_target_review.member_start(p_actor uuid,p_session uuid,p_ops uuid[],p_scope uuid,p_operation uuid,p_rule bigint,p_control bigint) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; s kits_live_consent_candidate.core_state%rowtype; e kits_live_consent_candidate.core_operation%rowtype;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_scope IS NULL OR p_operation IS NULL OR p_rule IS NULL OR p_control IS NULL OR p_rule<0 OR p_control<0 THEN RETURN NULL;END IF;
 IF NOT kits_live_consent_candidate.core_actor_scope(p_actor,p_session,p_ops,p_scope,false) THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope;IF NOT FOUND OR r.owner_id<>p_actor THEN RETURN NULL;END IF;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE;IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 SELECT * INTO e FROM kits_live_consent_candidate.core_operation WHERE id=p_operation;
 IF FOUND THEN IF e.scope_id<>p_scope OR e.actor_id<>p_actor OR e.action<>'start' OR e.expected_rule IS DISTINCT FROM p_rule OR e.expected_control IS DISTINCT FROM p_control THEN RETURN NULL;END IF;RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled','replayed',true);END IF;
 IF NOT EXISTS(SELECT 1 FROM kits_live_consent_candidate.management_event m JOIN kits_live_consent_candidate.target_attestation a ON a.id=m.attestation_id AND a.used_operation=m.operation_id WHERE m.scope_id=r.id AND m.result_revision=r.revision AND a.owner_id=r.owner_id AND a.connection_id=r.connection_id AND a.connection_revision=r.connection_revision AND a.account=r.account AND a.campaign=r.campaign AND a.ad_group=r.ad_group AND a.product=r.product) THEN RETURN NULL;END IF;
 IF NOT coalesce((SELECT enabled FROM kits_live_consent_candidate.core_gate WHERE id FOR SHARE),false) OR s.control_version<>p_control OR r.revision<>p_rule OR s.rule_revision<>r.revision OR s.running OR NOT s.single_writer_agreement OR s.confirmed_bid IS NULL OR EXISTS(SELECT 1 FROM kits_exec_review.attempt WHERE scope_id=p_scope AND state IN ('claimed','sending','consumed','unconfirmed','paused')) OR NOT public.kits_autobid_live_consent_guard_candidate(p_scope,r.revision) THEN RETURN NULL;END IF;
 UPDATE kits_live_consent_candidate.core_state SET running=true,control_version=control_version+1 WHERE scope_id=p_scope;
 INSERT INTO kits_live_consent_candidate.core_operation(id,scope_id,actor_id,action,expected_rule,expected_control) VALUES(p_operation,p_scope,p_actor,'start',p_rule,p_control);
 RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled','replayed',false);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kits_target_review.member_start(uuid,uuid,uuid[],uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
-- An invalidated connection fences the same durable controls atomically. The
-- connection UPDATE already owns its row; NOWAIT prevents reverse-lock waits.
-- A conflict aborts the entire disconnect instead of leaving a partial fence.
CREATE FUNCTION kits_target_review.connection_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x uuid;
BEGIN
 IF TG_OP='UPDATE' AND ROW(NEW.user_id,NEW.status,NEW.revision,NEW.customer_id) IS NOT DISTINCT FROM ROW(OLD.user_id,OLD.status,OLD.revision,OLD.customer_id) THEN RETURN NEW;END IF;
 FOR x IN SELECT s.scope_id FROM kits_live_consent_candidate.core_state s JOIN kits_live_consent_candidate.rule r ON r.id=s.scope_id WHERE r.connection_id=OLD.id ORDER BY s.scope_id FOR UPDATE OF s NOWAIT LOOP
  UPDATE kits_live_consent_candidate.core_state SET running=false,control_version=control_version+1,confirmed_bid=NULL,single_writer_agreement=false WHERE scope_id=x;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE TRIGGER target_review_connection_changed AFTER UPDATE OF user_id,status,revision,customer_id ON kitsnode_ads_private.connections FOR EACH ROW EXECUTE FUNCTION kits_target_review.connection_changed();
REVOKE ALL ON FUNCTION kits_target_review.connection_changed() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER target_review_connection_deleted BEFORE DELETE ON kitsnode_ads_private.connections FOR EACH ROW EXECUTE FUNCTION kits_target_review.connection_changed();
-- Synthetic deletion reservation fixture; production deletion uses a broader
-- lifecycle and needs independent lock-order and retention review.
CREATE FUNCTION kits_target_review.deletion_reserved() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x uuid;
BEGIN
 FOR x IN SELECT s.scope_id FROM kits_live_consent_candidate.core_state s JOIN kits_live_consent_candidate.rule r ON r.id=s.scope_id WHERE r.owner_id=NEW.subject_id ORDER BY s.scope_id FOR UPDATE OF s NOWAIT LOOP
  UPDATE kits_live_consent_candidate.core_state SET running=false,control_version=control_version+1,confirmed_bid=NULL,single_writer_agreement=false WHERE scope_id=x;
 END LOOP;RETURN NEW;
END $$;
CREATE TRIGGER target_review_deletion_reserved AFTER INSERT ON kitsnode_member_private.deletion_access_blocks FOR EACH ROW EXECUTE FUNCTION kits_target_review.deletion_reserved();
REVOKE ALL ON FUNCTION kits_target_review.deletion_reserved() FROM PUBLIC,anon,authenticated,service_role;
