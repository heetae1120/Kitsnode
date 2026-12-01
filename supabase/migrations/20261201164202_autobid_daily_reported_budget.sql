-- Stop-only reported-cost add-on. Does not enable the execution gate, start a
-- rule, grant direct execution writes, or claim complete provider coverage.
CREATE TABLE kitsnode_autobid_execution.reported_daily_spend (
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE CASCADE,
 product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 owner_id uuid NOT NULL, customer_id text NOT NULL, ad_account_id text NOT NULL,
 connection_revision bigint NOT NULL, connection_generation uuid NOT NULL,
 delegation_generation uuid NOT NULL, registry_version bigint NOT NULL,
 campaign_id text NOT NULL, group_id text NOT NULL, day_kst date NOT NULL,
 spend_won bigint NOT NULL CHECK(spend_won BETWEEN 0 AND 9007199254740991),
 observed_at_ms bigint NOT NULL CHECK(observed_at_ms BETWEEN 0 AND 8640000000000000),
 PRIMARY KEY(connection_id,product_id)
);
ALTER TABLE kitsnode_autobid_execution.reported_daily_spend ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_execution.reported_daily_spend FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE INDEX reported_daily_spend_day ON kitsnode_autobid_execution.reported_daily_spend(day_kst,connection_id,product_id);
CREATE INDEX reported_budget_rules_target ON kitsnode_autobid_execution.rules(connection_id,product_id);

CREATE FUNCTION kitsnode_autobid_admin.purge_reported_daily_spend(p_limit integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE removed integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'invalid_limit'; END IF;
 WITH due AS (SELECT connection_id,product_id FROM kitsnode_autobid_execution.reported_daily_spend
  WHERE day_kst<(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date ORDER BY day_kst,connection_id,product_id LIMIT p_limit FOR UPDATE SKIP LOCKED),
 deleted AS (DELETE FROM kitsnode_autobid_execution.reported_daily_spend e USING due d WHERE e.connection_id=d.connection_id AND e.product_id=d.product_id RETURNING e.connection_id)
 SELECT count(*) INTO removed FROM deleted;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.purge_reported_daily_spend(integer) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='2s' AS $$
DECLARE batch integer; removed integer:=0; attempt integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('kitsnode-reported-budget-cleanup-v1',0)) THEN RETURN 0; END IF;
 FOR attempt IN 1..100 LOOP
  batch:=kitsnode_autobid_admin.purge_reported_daily_spend(1000);
  IF batch IS NULL OR batch<0 OR batch>1000 THEN RAISE EXCEPTION 'invalid_cleanup_count'; END IF;
  removed:=removed+batch;
  EXIT WHEN batch<1000;
 END LOOP;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.clear_reported_daily_spend() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT NEW.active OR NOT NEW.read_allowed OR OLD.owner_id IS DISTINCT FROM NEW.owner_id
  OR OLD.revision IS DISTINCT FROM NEW.revision OR OLD.connection_generation IS DISTINCT FROM NEW.connection_generation
  OR OLD.delegation_generation IS DISTINCT FROM NEW.delegation_generation THEN
  DELETE FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=OLD.id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.clear_reported_daily_spend() FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TRIGGER clear_reported_daily_spend_on_change AFTER UPDATE OF active,read_allowed,owner_id,revision,connection_generation,delegation_generation ON kitsnode_autobid_admin.connections FOR EACH ROW EXECUTE FUNCTION kitsnode_autobid_admin.clear_reported_daily_spend();

CREATE FUNCTION kitsnode_autobid_admin.reported_daily_budget(
 p_actor uuid,p_session uuid,p_expires bigint,p_binding jsonb,p_mode text,
 p_date date DEFAULT NULL,p_amount bigint DEFAULT NULL,p_observed bigint DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record; subject record; blocks record; ref uuid;
 c kitsnode_autobid_admin.connections%rowtype; t kitsnode_autobid_admin.product_targets%rowtype;
 e kitsnode_autobid_execution.reported_daily_spend%rowtype;
 today date; now_ms bigint; start_ms bigint; authority bytea; authority_hex text; authority_id uuid;
 configured integer:=0; running_count integer:=0; stopped integer:=0; budget bigint; latched boolean:=false;
 cost bigint; observed bigint; stored boolean:=false;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_mode IS NULL OR p_mode NOT IN('read','observe','enforce')
  OR jsonb_typeof(p_binding) IS DISTINCT FROM 'object'
  OR p_binding-ARRAY['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration']<>'{}'::jsonb
  OR NOT(p_binding ?& ARRAY['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration']) THEN RETURN NULL; END IF;
 IF p_mode='observe' AND (p_date IS NULL OR p_amount IS NULL OR p_observed IS NULL OR p_amount<0 OR p_amount>9007199254740991 OR p_observed<0 OR p_observed>8640000000000000) THEN RETURN NULL; END IF;
 IF p_mode<>'observe' AND (p_date IS NOT NULL OR p_amount IS NOT NULL OR p_observed IS NOT NULL) THEN RETURN NULL; END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL; END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true
  OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL; END IF;
 SELECT owner_id INTO ref FROM kitsnode_autobid_admin.connections WHERE id=(p_binding->>'connectionId')::uuid;
 IF ref IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(ref);
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(ref);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false
  OR NOT kitsnode_autobid_admin.subject_health(ref) THEN RETURN NULL; END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=(p_binding->>'connectionId')::uuid FOR UPDATE;
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM ref OR NOT c.active OR NOT c.read_allowed OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
 authority:=sha256(convert_to('kitsnode-admin-registry','UTF8')||decode('00','hex')||convert_to('{"version":"'||registry.version::text||'","ids":['||(SELECT string_agg('"'||lower(id::text)||'"',',' ORDER BY lower(id::text)) FROM unnest(registry.ids) id)||']}','UTF8'));
 authority:=set_byte(authority,6,(get_byte(authority,6)&15)|128);authority:=set_byte(authority,8,(get_byte(authority,8)&63)|128);
 authority_hex:=substring(encode(authority,'hex'),1,32);
 authority_id:=(substring(authority_hex,1,8)||'-'||substring(authority_hex,9,4)||'-'||substring(authority_hex,13,4)||'-'||substring(authority_hex,17,4)||'-'||substring(authority_hex,21,12))::uuid;
 IF c.owner_id IS DISTINCT FROM (p_binding->>'ownerId')::uuid OR c.customer_id IS DISTINCT FROM p_binding->>'customerId'
  OR c.ad_account_id IS DISTINCT FROM p_binding->>'adAccountId' OR c.revision IS DISTINCT FROM (p_binding->>'connectionRevision')::bigint
  OR c.delegation_generation IS DISTINCT FROM (p_binding->>'delegationGeneration')::uuid OR authority_id IS DISTINCT FROM (p_binding->>'authorityGeneration')::uuid THEN RETURN NULL; END IF;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=c.id AND product_id=p_binding->>'productId' FOR SHARE;
 IF NOT FOUND OR NOT t.active OR t.connection_generation<>c.connection_generation OR t.delegation_generation<>c.delegation_generation
  OR t.campaign_id IS DISTINCT FROM p_binding->>'campaignId' OR t.group_id IS DISTINCT FROM p_binding->>'groupId'
  OR (p_mode='observe' AND t.verified_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 PERFORM id FROM kitsnode_autobid_execution.rules WHERE connection_id=c.id AND product_id=t.product_id ORDER BY id LIMIT 1001 FOR UPDATE;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000);today:=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
 start_ms:=floor(extract(epoch FROM (today::timestamp AT TIME ZONE 'Asia/Seoul'))*1000);
 IF p_mode='observe' AND (p_date<>today OR p_observed<start_ms OR p_observed>now_ms) THEN RETURN NULL; END IF;
 SELECT * INTO e FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=c.id AND product_id=t.product_id FOR UPDATE;
 IF p_mode='observe' AND (e.connection_id IS NULL OR e.day_kst<today OR p_observed>e.observed_at_ms) THEN
  INSERT INTO kitsnode_autobid_execution.reported_daily_spend(connection_id,product_id,owner_id,customer_id,ad_account_id,connection_revision,connection_generation,delegation_generation,registry_version,campaign_id,group_id,day_kst,spend_won,observed_at_ms)
   VALUES(c.id,t.product_id,c.owner_id,c.customer_id,c.ad_account_id,c.revision,c.connection_generation,c.delegation_generation,registry.version,t.campaign_id,t.group_id,today,p_amount,p_observed)
   ON CONFLICT(connection_id,product_id) DO UPDATE SET owner_id=excluded.owner_id,customer_id=excluded.customer_id,ad_account_id=excluded.ad_account_id,connection_revision=excluded.connection_revision,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,registry_version=excluded.registry_version,campaign_id=excluded.campaign_id,group_id=excluded.group_id,day_kst=excluded.day_kst,spend_won=excluded.spend_won,observed_at_ms=excluded.observed_at_ms RETURNING * INTO e;
  stored:=true;
 END IF;
 IF e.day_kst=today AND e.owner_id=c.owner_id AND e.customer_id=c.customer_id AND e.ad_account_id=c.ad_account_id AND e.connection_revision=c.revision
  AND e.connection_generation=c.connection_generation AND e.delegation_generation=c.delegation_generation AND e.registry_version=registry.version
  AND e.campaign_id=t.campaign_id AND e.group_id=t.group_id AND e.observed_at_ms BETWEEN start_ms AND now_ms THEN cost:=e.spend_won;observed:=e.observed_at_ms; END IF;
 SELECT count(*)::integer,min(daily_budget_won),coalesce(bool_or(stop_reason='daily_budget_reached' AND stop_day=today),false)
  INTO configured,budget,latched FROM kitsnode_autobid_execution.rules
  WHERE connection_id=c.id AND product_id=t.product_id AND customer_id=c.customer_id AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation
   AND campaign_id=t.campaign_id AND group_id=t.group_id AND admin_registry_version=registry.version;
 IF configured>1000 THEN RAISE EXCEPTION 'budget_rules_limit'; END IF;
 IF p_mode<>'read' THEN
  WITH stopped_rows AS (
   UPDATE kitsnode_autobid_execution.rules SET running=false,control_version=control_version+1,stop_reason='daily_budget_reached',stop_day=today,updated_at=clock_timestamp()
   WHERE connection_id=c.id AND product_id=t.product_id AND customer_id=c.customer_id AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation
    AND campaign_id=t.campaign_id AND group_id=t.group_id AND admin_registry_version=registry.version AND running AND control_version<9007199254740990
    AND (daily_budget_won=0 OR cost>=daily_budget_won) RETURNING id,control_version
  ), warned AS (
   INSERT INTO kitsnode_autobid_execution.warnings(rule_id,control_version,day_kst,reason) SELECT id,control_version,today,'daily_budget_reached' FROM stopped_rows ON CONFLICT DO NOTHING RETURNING id
  ) SELECT count(*)::integer INTO stopped FROM stopped_rows;
 END IF;
 SELECT count(*) FILTER(WHERE running)::integer,count(*) FILTER(WHERE NOT running AND stop_reason='daily_budget_reached' AND stop_day=today)::integer INTO running_count,stopped
  FROM kitsnode_autobid_execution.rules WHERE connection_id=c.id AND product_id=t.product_id AND customer_id=c.customer_id
  AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation AND campaign_id=t.campaign_id AND group_id=t.group_id AND admin_registry_version=registry.version;
 IF c.delegation_expires_at<=clock_timestamp() OR (p_mode='observe' AND t.verified_until<=clock_timestamp())
  OR NOT kitsnode_autobid_admin.subject_health(p_actor) OR NOT kitsnode_autobid_admin.subject_health(ref)
  OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RAISE EXCEPTION 'budget_authority_expired'; END IF;
 RETURN jsonb_build_object('ok',true,'date',today::text,'spendWon',cost,'observedAtMs',observed,'basis','reported_cumulative','coverage','unverified','dataThroughMs',NULL,
  'source',CASE WHEN cost IS NULL THEN 'unavailable' WHEN p_mode='observe' AND stored THEN 'fresh' ELSE 'cached' END,
  'status',CASE WHEN configured=0 THEN 'not_configured' WHEN budget=0 OR latched OR cost>=budget THEN 'reached' WHEN cost IS NULL THEN 'unavailable' ELSE 'under_budget' END,
  'budgetWon',budget,'configuredRules',configured,'runningRules',running_count,'stoppedRules',stopped,'mayBeDelayed',true);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.reported_daily_budget(uuid,uuid,bigint,jsonb,text,date,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.reported_daily_budget(uuid,uuid,bigint,jsonb,text,date,bigint,bigint) TO kitsnode_autobid_config_server;
