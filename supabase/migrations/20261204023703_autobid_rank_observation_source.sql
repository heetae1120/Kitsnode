-- Authenticated collector challenges and immutable exact-ad observations.
-- No raw table access is granted to configuration/runtime/worker roles.
CREATE TABLE kitsnode_autobid_admin.rank_collector_challenges (
 id uuid PRIMARY KEY,actor_id uuid NOT NULL,session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 profile_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.advertising_profiles(id),
 profile_revision bigint NOT NULL,
 rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),rule_version bigint NOT NULL,
 connection_generation uuid NOT NULL,delegation_generation uuid NOT NULL,
 bid integer NOT NULL CHECK(bid BETWEEN 50 AND 100000 AND bid%10=0),
 challenge jsonb NOT NULL,nonce_hash text NOT NULL CHECK(nonce_hash ~ '^[a-f0-9]{64}$'),
 issued_at_ms bigint NOT NULL,expires_at_ms bigint NOT NULL,consumed_at_ms bigint,
 CHECK(expires_at_ms>issued_at_ms AND expires_at_ms-issued_at_ms<=90000)
);
CREATE INDEX rank_collector_challenges_scope ON kitsnode_autobid_admin.rank_collector_challenges(connection_id,profile_id,issued_at_ms DESC);
CREATE TABLE kitsnode_autobid_admin.rank_collector_observations (
 id uuid PRIMARY KEY REFERENCES kitsnode_autobid_admin.rank_collector_challenges(id),
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 profile_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.advertising_profiles(id),
 profile_revision bigint NOT NULL,
 rule_id uuid NOT NULL REFERENCES kitsnode_autobid_execution.rules(id),rule_version bigint NOT NULL,
 connection_generation uuid NOT NULL,delegation_generation uuid NOT NULL,
 bid integer NOT NULL,observation jsonb NOT NULL,capture_fingerprint text NOT NULL CHECK(capture_fingerprint ~ '^[a-f0-9]{64}$'),
 observed_at_ms bigint NOT NULL,received_at_ms bigint NOT NULL
);
CREATE INDEX rank_collector_observations_scope ON kitsnode_autobid_admin.rank_collector_observations(connection_id,profile_id,profile_revision,bid,observed_at_ms DESC);
ALTER TABLE kitsnode_autobid_admin.rank_collector_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.rank_collector_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.rank_collector_challenges,kitsnode_autobid_admin.rank_collector_observations FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server,kitsnode_autobid_execution_worker;

CREATE FUNCTION kitsnode_autobid_admin.rank_observation_source(p_actor uuid,p_session uuid,p_expires bigint,p_action text,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE c kitsnode_autobid_admin.connections%rowtype;profile kitsnode_autobid_admin.advertising_profiles%rowtype;
 r kitsnode_autobid_execution.rules%rowtype;challenge kitsnode_autobid_admin.rank_collector_challenges%rowtype;
 scope jsonb;listed jsonb;data jsonb;output jsonb;ms bigint;cid uuid;pid uuid;requested_revision bigint;o jsonb;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_action NOT IN('issue','ingest') OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
 IF p_action='issue' THEN
  IF NOT(p ?& ARRAY['connectionId','campaignId','groupId','productId','profileId','profileRevision','collectorId','challengeId','nonceHash']) OR p-ARRAY['connectionId','campaignId','groupId','productId','profileId','profileRevision','collectorId','challengeId','nonceHash']<>'{}'::jsonb OR p->>'collectorId'!~'^[A-Za-z0-9._:-]{1,100}$' OR p->>'nonceHash'!~'^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
  scope:=p-ARRAY['profileId','profileRevision','collectorId','challengeId','nonceHash'];pid:=(p->>'profileId')::uuid;requested_revision:=(p->>'profileRevision')::bigint;
 ELSE
  IF NOT(p ?& ARRAY['challenge','nonceHash','observation','captureFingerprint']) OR p-ARRAY['challenge','nonceHash','observation','captureFingerprint']<>'{}'::jsonb THEN RETURN NULL;END IF;
  data:=p->'challenge';scope:=jsonb_build_object('connectionId',data->'connectionId','campaignId',data->'campaignId','groupId',data->'groupId','productId',data->'productId');pid:=(data->>'profileId')::uuid;requested_revision:=(data->>'profileRevision')::bigint;
 END IF;
 listed:=kitsnode_autobid_admin.advertising_profiles(p_actor,p_session,p_expires,scope||jsonb_build_object('action','list'));
 IF listed->'ok' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL;END IF;
 cid:=(scope->>'connectionId')::uuid;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(cid);
 SELECT * INTO profile FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.id=pid AND s.connection_id=cid AND s.generation=c.delegation_generation AND s.revision=requested_revision AND s.selected AND s.deleted_at IS NULL FOR UPDATE;
 -- Qualify revision explicitly below; the check also rejects absent/foreign IDs.
 IF profile.id IS NULL OR profile.revision IS DISTINCT FROM requested_revision OR profile.campaign_id IS DISTINCT FROM scope->>'campaignId' OR profile.group_id IS DISTINCT FROM scope->>'groupId' OR profile.product_id IS DISTINCT FROM scope->>'productId' OR profile.data->>'device' IS DISTINCT FROM 'pc' OR profile.data->>'searchSurface' IS DISTINCT FROM 'shopping' OR profile.data->>'representativeKeyword' IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE connection_id=cid AND product_id=profile.product_id AND campaign_id=profile.campaign_id AND group_id=profile.group_id AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation FOR UPDATE;
 IF r.id IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','rule_not_prepared');END IF;
 IF (profile.data->'settings')-ARRAY['dailyBudget'] IS DISTINCT FROM jsonb_build_object('minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows) THEN RETURN jsonb_build_object('ok',false,'reason','rule_profile_mismatch');END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF p_action='issue' THEN
  IF (SELECT count(*) FROM kitsnode_autobid_admin.rank_collector_challenges WHERE profile_id=pid AND issued_at_ms>ms-60000)>=5 THEN RETURN jsonb_build_object('ok',false,'reason','collector_rate_limit');END IF;
  output:=jsonb_build_object('id',(p->>'challengeId')::uuid,'collectorId',p->>'collectorId','connectionId',cid,'campaignId',profile.campaign_id,'groupId',profile.group_id,'productId',profile.product_id,'profileId',pid,'profileRevision',requested_revision,'keyword',profile.data->>'representativeKeyword','device','PC','surface','SHOPPING_SEARCH','bid',r.confirmed_bid,'issuedAtMs',ms,'expiresAtMs',least(ms+90000,p_expires),'sourceContract','naver_shopping_dom_shp_v1');
  IF (output->>'expiresAtMs')::bigint<=ms THEN RETURN NULL;END IF;
  INSERT INTO kitsnode_autobid_admin.rank_collector_challenges(id,actor_id,session_id,connection_id,profile_id,profile_revision,rule_id,rule_version,connection_generation,delegation_generation,bid,challenge,nonce_hash,issued_at_ms,expires_at_ms) VALUES((p->>'challengeId')::uuid,p_actor,p_session,cid,pid,requested_revision,r.id,r.rule_version,c.connection_generation,c.delegation_generation,r.confirmed_bid,output,p->>'nonceHash',ms,(output->>'expiresAtMs')::bigint);
  RETURN jsonb_build_object('ok',true,'challenge',output);
 END IF;
 SELECT * INTO challenge FROM kitsnode_autobid_admin.rank_collector_challenges WHERE id=(data->>'id')::uuid FOR UPDATE;
 IF NOT FOUND OR challenge.actor_id<>p_actor OR challenge.session_id<>p_session OR challenge.connection_id<>cid OR challenge.profile_id<>pid OR challenge.profile_revision<>requested_revision OR challenge.rule_id<>r.id OR challenge.rule_version<>r.rule_version OR challenge.connection_generation<>c.connection_generation OR challenge.delegation_generation<>c.delegation_generation OR challenge.bid<>r.confirmed_bid OR challenge.challenge<>data-'nonce' OR challenge.nonce_hash<>p->>'nonceHash' OR challenge.consumed_at_ms IS NOT NULL OR challenge.expires_at_ms<=ms THEN RETURN jsonb_build_object('ok',false,'reason','challenge_unavailable');END IF;
 o:=p->'observation';
 IF jsonb_typeof(o) IS DISTINCT FROM 'object' OR o->>'connectionId' IS DISTINCT FROM cid::text OR o->>'campaignId' IS DISTINCT FROM profile.campaign_id OR o->>'groupId' IS DISTINCT FROM profile.group_id OR o->>'productId' IS DISTINCT FROM profile.product_id OR o->>'keyword' IS DISTINCT FROM profile.data->>'representativeKeyword' OR o->>'collectorId' IS DISTINCT FROM data->>'collectorId' OR o->>'device' IS DISTINCT FROM 'PC' OR o->>'surface' IS DISTINCT FROM 'SHOPPING_SEARCH' OR o->>'placement' IS DISTINCT FROM 'AD' OR o->>'groupAttribution' IS DISTINCT FROM 'exact_ad_id' OR o->>'status' NOT IN('observed','not_found') OR p->>'captureFingerprint'!~'^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
 IF jsonb_typeof(o->'observedAtMs') IS DISTINCT FROM 'number' OR o->>'observedAtMs'!~'^[0-9]{1,16}$' OR (o->>'observedAtMs')::bigint<challenge.issued_at_ms OR (o->>'observedAtMs')::bigint>ms OR ms-(o->>'observedAtMs')::bigint>120000 THEN RETURN NULL;END IF;
 IF o->>'status'='observed' AND (jsonb_typeof(o->'rank') IS DISTINCT FROM 'number' OR o->>'rank'!~'^[1-9][0-9]{0,2}$' OR (o->>'rank')::integer>100 OR (o->>'searchedThroughRank')::integer<(o->>'rank')::integer OR (o->>'searchedThroughRank')::integer>100) THEN RETURN NULL;END IF;
 INSERT INTO kitsnode_autobid_admin.rank_collector_observations(id,connection_id,profile_id,profile_revision,rule_id,rule_version,connection_generation,delegation_generation,bid,observation,capture_fingerprint,observed_at_ms,received_at_ms) VALUES(challenge.id,cid,pid,requested_revision,r.id,r.rule_version,c.connection_generation,c.delegation_generation,r.confirmed_bid,o,p->>'captureFingerprint',(o->>'observedAtMs')::bigint,ms);
 UPDATE kitsnode_autobid_admin.rank_collector_challenges SET consumed_at_ms=ms WHERE id=challenge.id;
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'collector_authority_expired';END IF;
 RETURN jsonb_build_object('ok',true,'observationId',challenge.id,'profileId',pid,'profileRevision',requested_revision,'observedAtMs',(o->>'observedAtMs')::bigint,'status',o->>'status');
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.rank_observation_source(uuid,uuid,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_execution_worker;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_source(uuid,uuid,bigint,text,jsonb) TO kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.rank_observation_worker(p_admin uuid,p_claim jsonb,p_max_lateness integer DEFAULT 60000) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE r kitsnode_autobid_execution.rules%rowtype;p kitsnode_autobid_admin.advertising_profiles%rowtype;items jsonb;ids jsonb;ms bigint;last_changed bigint;context jsonb;subject jsonb;mode text;
BEGIN
 IF p_max_lateness IS NULL OR p_max_lateness NOT BETWEEN 1 AND 599999 THEN RETURN NULL;END IF;
 -- A distinct reviewed classification envelope supports mixed legacy/profile
 -- workers. A failed source read is never evidence that a group is legacy.
 IF p_claim->>'action'='classify' THEN
  IF jsonb_typeof(p_claim) IS DISTINCT FROM 'object' OR NOT(p_claim ? 'action') OR (p_claim ? 'claim')=(p_claim ? 'binding') OR p_claim-ARRAY['action','claim','binding']<>'{}'::jsonb THEN RETURN NULL;END IF;
  subject:=coalesce(p_claim->'claim',p_claim->'binding');
  IF jsonb_typeof(subject) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
  IF p_claim ? 'claim' AND kitsnode_autobid_admin.worker_action(p_admin,'verify',jsonb_build_object('ruleId',subject->'ruleId','claim',subject,'maxLatenessMs',p_max_lateness)) IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL;END IF;
  context:=kitsnode_autobid_admin.worker_action(p_admin,'context',jsonb_build_object('ruleId',subject->'ruleId'));
  IF context IS NULL OR p_claim ? 'binding' AND subject IS DISTINCT FROM context THEN RETURN NULL;END IF;
  SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE id=(subject->>'ruleId')::uuid FOR SHARE;IF NOT FOUND THEN RETURN NULL;END IF;
  IF NOT EXISTS(SELECT FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=r.connection_id AND group_id=r.group_id) THEN
   mode:='legacy';
  ELSE
   mode:='hold';
   SELECT * INTO p FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=r.connection_id AND generation=r.delegation_generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND product_id=r.product_id AND selected AND deleted_at IS NULL FOR SHARE;
   IF FOUND AND p.data->>'device'='pc' AND p.data->>'searchSurface'='shopping' AND length(btrim(coalesce(p.data->>'representativeKeyword','')))>0 AND p.data->'settings'=jsonb_build_object('minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows,'dailyBudget',r.daily_budget_won) THEN mode:='observed';END IF;
  END IF;
  RETURN jsonb_build_object('mode',mode,'binding',context,'ruleVersion',r.rule_version,'controlVersion',r.control_version,'profileId',CASE WHEN mode='observed' THEN p.id ELSE NULL END,'profileRevision',CASE WHEN mode='observed' THEN p.revision ELSE NULL END);
 END IF;
 IF kitsnode_autobid_admin.worker_action(p_admin,'verify',jsonb_build_object('ruleId',p_claim->'ruleId','claim',p_claim,'maxLatenessMs',p_max_lateness)) IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL;END IF;
 SELECT * INTO r FROM kitsnode_autobid_execution.rules WHERE id=(p_claim->>'ruleId')::uuid FOR SHARE;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO p FROM kitsnode_autobid_admin.advertising_profiles WHERE connection_id=r.connection_id AND generation=r.delegation_generation AND campaign_id=r.campaign_id AND group_id=r.group_id AND product_id=r.product_id AND selected AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND OR p.data->>'device' IS DISTINCT FROM 'pc' OR p.data->>'searchSurface' IS DISTINCT FROM 'shopping' OR p.data->>'representativeKeyword' IS NULL OR (p.data->'settings')-ARRAY['dailyBudget'] IS DISTINCT FROM jsonb_build_object('minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows) THEN RETURN NULL;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);last_changed:=floor(extract(epoch FROM greatest(r.updated_at,p.updated_at))*1000);
 SELECT coalesce(jsonb_agg(s.observation ORDER BY s.observed_at_ms,s.id),'[]'::jsonb),coalesce(jsonb_agg(s.id ORDER BY s.observed_at_ms,s.id),'[]'::jsonb) INTO items,ids FROM(SELECT * FROM kitsnode_autobid_admin.rank_collector_observations WHERE connection_id=r.connection_id AND profile_id=p.id AND profile_revision=p.revision AND rule_id=r.id AND rule_version=r.rule_version AND connection_generation=r.connection_generation AND delegation_generation=r.delegation_generation AND bid=r.confirmed_bid AND observed_at_ms BETWEEN greatest(ms-120000,last_changed) AND ms ORDER BY observed_at_ms DESC,id DESC LIMIT 2) s;
 RETURN jsonb_build_object('enabled',true,'profile',kitsnode_autobid_admin.advertising_profile_json(p)||jsonb_build_object('campaignId',p.campaign_id,'groupId',p.group_id,'productId',p.product_id),'binding',jsonb_build_object('ruleId',r.id,'ruleVersion',r.rule_version,'connectionId',r.connection_id,'connectionGeneration',r.connection_generation,'delegationGeneration',r.delegation_generation,'campaignId',r.campaign_id,'groupId',r.group_id,'productId',r.product_id,'profileId',p.id,'profileRevision',p.revision),'evidence',jsonb_build_object('profileId',p.id,'profileRevision',p.revision,'bid',r.confirmed_bid,'lastChangedAtMs',last_changed,'observations',items,'observationIds',ids));
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) TO kitsnode_autobid_execution_worker;
