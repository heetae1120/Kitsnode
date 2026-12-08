-- Atomic start fence for groups using saved keyword profiles. Legacy groups
-- without profiles retain their existing consent/control contract unchanged.
CREATE FUNCTION kitsnode_autobid_admin.enforce_profile_start_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='5s' AS $$
DECLARE c kitsnode_autobid_admin.connections%rowtype;p kitsnode_autobid_admin.advertising_profiles%rowtype;a record;settings jsonb;
BEGIN
 IF NEW.running IS DISTINCT FROM true THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN IF OLD.running IS TRUE THEN RETURN NEW;END IF;END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=NEW.connection_id FOR UPDATE;
 IF NOT EXISTS(SELECT FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=NEW.connection_id AND generation=c.delegation_generation AND group_id=NEW.group_id AND deleted_at IS NULL) THEN RETURN NEW;END IF;
 IF c.id IS NULL OR NOT c.active OR NOT c.read_allowed OR NOT c.write_allowed OR c.delegation_expires_at<=clock_timestamp() OR NEW.connection_generation<>c.connection_generation OR NEW.delegation_generation<>c.delegation_generation THEN RAISE EXCEPTION 'profile_start_not_ready' USING ERRCODE='55000';END IF;
 SELECT * INTO p FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=c.id AND generation=c.delegation_generation AND campaign_id=NEW.campaign_id AND group_id=NEW.group_id AND product_id=NEW.product_id AND selected AND deleted_at IS NULL FOR UPDATE;
 settings:=jsonb_build_object('minBid',NEW.min_bid,'maxBid',NEW.max_bid,'maxChange',NEW.max_change,'windows',NEW.windows,'dailyBudget',NEW.daily_budget_won);
 IF p.id IS NULL OR p.data->'settings' IS DISTINCT FROM settings OR p.data->>'device' IS DISTINCT FROM 'pc' OR p.data->>'searchSurface' IS DISTINCT FROM 'shopping' OR p.data->>'representativeKeyword' IS NULL THEN RAISE EXCEPTION 'profile_start_not_ready' USING ERRCODE='55000';END IF;
 SELECT approved_by,session_id INTO a FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=NEW.id AND rule_version=NEW.rule_version AND active AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND OR NOT kitsnode_autobid_admin.cross_exclusion_profile_start_ready(a.approved_by,a.session_id,c.id,NEW.group_id,NEW.product_id,settings) THEN RAISE EXCEPTION 'profile_start_not_ready' USING ERRCODE='55000';END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.enforce_profile_start_guard() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER enforce_profile_start_guard BEFORE INSERT OR UPDATE OF running ON kitsnode_autobid_execution.rules FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.enforce_profile_start_guard();
