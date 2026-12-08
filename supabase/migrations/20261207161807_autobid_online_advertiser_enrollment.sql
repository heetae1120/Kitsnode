-- Additive enrollment helper. Creates a new read-only connection only.
-- Existing connection generations, rules and the global execution gate stay unchanged.
-- The original managed_connection function and installation receipt remain intact.
-- Reviewed add-on. The immutable baseline and its receipts remain unchanged.
-- Owner denotes the designated program administrator, not advertiser identity.
CREATE OR REPLACE FUNCTION kitsnode_autobid_admin.connect_managed_advertiser(p_actor uuid,p_session uuid,p_expires bigint,p_generation uuid,p_action text,p_input jsonb,p_operation uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;c kitsnode_autobid_admin.connections%rowtype;
 prior kitsnode_autobid_admin.operations%rowtype;review jsonb;material jsonb;result jsonb;evidence jsonb;
 ms bigint;deadline bigint;expiry timestamptz;generation uuid;bytes bytea;hex text;digest text;mode text;cid uuid;customer text;account text;expected bigint;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_generation IS NULL OR p_action IS NULL OR p_action NOT IN('review','apply') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR cardinality(registry.ids)<>1 OR registry.ids[1] IS DISTINCT FROM p_actor THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);
 IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 bytes:=sha256(convert_to('kitsnode-admin-registry','UTF8')||decode('00','hex')||convert_to('{"version":'||to_json(registry.version::text)::text||',"ids":'||array_to_json(registry.ids)::text||'}','UTF8'));
 bytes:=set_byte(set_byte(substring(bytes FROM 1 FOR 16),6,(get_byte(bytes,6)&15)|128),8,(get_byte(bytes,8)&63)|128);hex:=encode(bytes,'hex');
 generation:=(substr(hex,1,8)||'-'||substr(hex,9,4)||'-'||substr(hex,13,4)||'-'||substr(hex,17,4)||'-'||substr(hex,21,12))::uuid;
 IF generation<>p_generation THEN RETURN NULL;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);mode:=p_input->>'mode';
 IF mode IS DISTINCT FROM 'connect' THEN RETURN NULL;END IF;
 IF p_action='apply' THEN
  IF p_operation IS NULL OR NOT(p_input ?& ARRAY['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest']) OR p_input-ARRAY['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest']<>'{}'::jsonb THEN RETURN NULL;END IF;
  IF p_input->'version' IS DISTINCT FROM '1'::jsonb OR p_input->>'registryVersion' IS DISTINCT FROM registry.version::text OR p_input->>'authorityGeneration' IS DISTINCT FROM generation::text OR jsonb_typeof(p_input->'expectedRevision') IS DISTINCT FROM 'number' OR p_input->>'expectedRevision' !~ '^[0-9]{1,16}$' OR jsonb_typeof(p_input->'reviewedAtMs') IS DISTINCT FROM 'number' OR p_input->>'reviewedAtMs' !~ '^[0-9]{1,16}$' OR jsonb_typeof(p_input->'expiresAtMs') IS DISTINCT FROM 'number' OR p_input->>'expiresAtMs' !~ '^[0-9]{1,16}$' OR jsonb_typeof(p_input->'reviewDigest') IS DISTINCT FROM 'string' OR p_input->>'reviewDigest' !~ '^[a-f0-9]{64}$' THEN RETURN NULL;END IF;
  deadline:=(p_input->>'expiresAtMs')::bigint;
  IF (p_input->>'reviewedAtMs')::bigint>ms OR deadline<=ms OR deadline<= (p_input->>'reviewedAtMs')::bigint OR deadline-(p_input->>'reviewedAtMs')::bigint>120000 OR deadline>p_expires THEN RETURN NULL;END IF;
  material:=jsonb_build_object('actorId',p_actor,'sessionId',p_session,'actorExpiresAtMs',p_expires,'review',p_input-'reviewDigest');
  digest:=encode(sha256(convert_to(material::text,'UTF8')),'hex');
  IF p_input->>'reviewDigest' IS DISTINCT FROM digest THEN RETURN NULL;END IF;
  review:=p_input;cid:=(review->>'connectionId')::uuid;expected:=(review->>'expectedRevision')::bigint;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
  SELECT * INTO prior FROM kitsnode_autobid_admin.operations WHERE id=p_operation;
  IF FOUND THEN
   IF prior.actor_id<>p_actor OR prior.session_id<>p_session OR prior.connection_id<>cid OR prior.kind<>(CASE WHEN mode='connect' THEN 'connection' ELSE 'disconnect' END) OR prior.payload<>review THEN RETURN NULL;END IF;
   SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=cid FOR UPDATE;
   IF NOT FOUND OR c.revision::text IS DISTINCT FROM prior.result->>'revision' OR c.connection_generation::text IS DISTINCT FROM prior.result->>'connectionGeneration' OR c.delegation_generation::text IS DISTINCT FROM prior.result->>'delegationGeneration' THEN RETURN NULL;END IF;
   IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
   RETURN prior.result||jsonb_build_object('replayed',true);
  END IF;
 ELSE
  IF p_operation IS NOT NULL THEN RETURN NULL;END IF;
  IF mode='connect' THEN
   IF NOT(p_input ?& ARRAY['mode','adAccountId','customerId','evidence']) OR p_input-ARRAY['mode','adAccountId','customerId','evidence']<>'{}'::jsonb THEN RETURN NULL;END IF;
   cid:=gen_random_uuid();expected:=0;
  ELSE
   IF NOT(p_input ?& ARRAY['mode','connectionId']) OR p_input-ARRAY['mode','connectionId']<>'{}'::jsonb THEN RETURN NULL;END IF;
   cid:=(p_input->>'connectionId')::uuid;
  END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(cid::text,0));
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=cid FOR UPDATE;
 IF mode='connect' THEN
  IF FOUND OR expected<>0 THEN RETURN NULL;END IF;
  customer:=p_input->>'customerId';account:=p_input->>'adAccountId';evidence:=p_input->'evidence';
  IF customer IS NULL OR account IS NULL OR customer !~ '^[1-9][0-9]{0,15}$' OR account !~ '^[1-9][0-9]{0,15}$' OR jsonb_typeof(evidence) IS DISTINCT FROM 'object' OR NOT(evidence ?& ARRAY['reference','termsVersion','scope','expiresAt']) OR evidence-ARRAY['reference','termsVersion','scope','expiresAt']<>'{}'::jsonb THEN RETURN NULL;END IF;
  IF jsonb_typeof(evidence->'reference') IS DISTINCT FROM 'string' OR length(btrim(evidence->>'reference')) NOT BETWEEN 1 AND 500 OR length(evidence->>'reference')>500 OR evidence->>'reference' ~ '[[:cntrl:]]' OR jsonb_typeof(evidence->'termsVersion') IS DISTINCT FROM 'string' OR length(btrim(evidence->>'termsVersion')) NOT BETWEEN 1 AND 100 OR length(evidence->>'termsVersion')>100 OR evidence->>'termsVersion' ~ '[[:cntrl:]]' OR jsonb_typeof(evidence->'scope') IS DISTINCT FROM 'string' OR length(btrim(evidence->>'scope')) NOT BETWEEN 1 AND 2000 OR length(evidence->>'scope')>2000 OR evidence->>'scope' ~ '[[:cntrl:]]' OR evidence->>'expiresAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN RETURN NULL;END IF;
  expiry:=(evidence->>'expiresAt')::timestamptz;
  IF expiry<=clock_timestamp() OR to_char(expiry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>evidence->>'expiresAt' THEN RETURN NULL;END IF;
  -- Unique partial indexes are the final concurrent arbiter. No existing
  -- advertiser association is silently reassigned, revived or upgraded.
  IF EXISTS(SELECT FROM kitsnode_autobid_admin.connections WHERE active AND (customer_id=customer OR ad_account_id=account)) THEN RETURN NULL;END IF;
  IF p_action='apply' AND (review->'readAllowed' IS DISTINCT FROM 'true'::jsonb OR review->'configureAllowed' IS DISTINCT FROM 'false'::jsonb OR review->'writeAllowed' IS DISTINCT FROM 'false'::jsonb OR review->'connectionGeneration' IS DISTINCT FROM 'null'::jsonb OR review->'delegationGeneration' IS DISTINCT FROM 'null'::jsonb) THEN RETURN NULL;END IF;
 ELSE
  IF NOT FOUND OR c.owner_id IS DISTINCT FROM p_actor OR c.customer_id IS NULL OR c.ad_account_id IS NULL THEN RETURN NULL;END IF;
  customer:=c.customer_id;account:=c.ad_account_id;evidence:=jsonb_build_object('reference',c.evidence_ref,'termsVersion',c.terms_version,'scope',c.delegation_scope,'expiresAt',to_char(c.delegation_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  IF p_action='apply' AND (expected<>c.revision OR review->>'customerId' IS DISTINCT FROM customer OR review->>'adAccountId' IS DISTINCT FROM account OR review->'evidence' IS DISTINCT FROM evidence OR review->>'connectionGeneration' IS DISTINCT FROM c.connection_generation::text OR review->>'delegationGeneration' IS DISTINCT FROM c.delegation_generation::text OR review->'readAllowed' IS DISTINCT FROM to_jsonb(c.read_allowed) OR review->'configureAllowed' IS DISTINCT FROM to_jsonb(c.configure_allowed) OR review->'writeAllowed' IS DISTINCT FROM to_jsonb(c.write_allowed)) THEN RETURN NULL;END IF;
  expected:=c.revision;
 END IF;
 IF p_action='review' THEN
  ms:=floor(extract(epoch FROM clock_timestamp())*1000);deadline:=least(ms+120000,p_expires);
  IF deadline<=ms THEN RETURN NULL;END IF;
  review:=jsonb_build_object('version',1,'mode',mode,'connectionId',cid,'expectedRevision',expected,'customerId',customer,'adAccountId',account,'evidence',evidence,'readAllowed',CASE WHEN mode='connect' THEN true ELSE c.read_allowed END,'configureAllowed',CASE WHEN mode='connect' THEN false ELSE c.configure_allowed END,'writeAllowed',CASE WHEN mode='connect' THEN false ELSE c.write_allowed END,'authorityGeneration',generation,'registryVersion',registry.version::text,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'reviewedAtMs',ms,'expiresAtMs',deadline);
  material:=jsonb_build_object('actorId',p_actor,'sessionId',p_session,'actorExpiresAtMs',p_expires,'review',review);
  IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
  RETURN review||jsonb_build_object('reviewDigest',encode(sha256(convert_to(material::text,'UTF8')),'hex'));
 END IF;
 IF mode='connect' THEN
  INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at)
  VALUES(cid,p_actor,customer,account,1,gen_random_uuid(),gen_random_uuid(),true,true,false,false,evidence->>'reference',evidence->>'termsVersion',evidence->>'scope',expiry);
 ELSE
  SELECT to_jsonb(d) INTO result FROM kitsnode_autobid_admin.disconnect_connection(cid,expected) d;
  IF result->'ok' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'disconnect_failed';END IF;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=cid;
 result:=coalesce(result,'{}'::jsonb)||jsonb_build_object('ok',true,'mode',mode,'connectionId',cid,'revision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'replayed',false);
 INSERT INTO kitsnode_autobid_admin.operations(id,actor_id,session_id,connection_id,kind,payload,result) VALUES(p_operation,p_actor,p_session,cid,CASE WHEN mode='connect' THEN 'connection' ELSE 'disconnect' END,review,result);
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR mode='connect' AND expiry<=clock_timestamp() THEN RAISE EXCEPTION 'authority_expired';END IF;
 RETURN result;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.connect_managed_advertiser(uuid,uuid,bigint,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.connect_managed_advertiser(uuid,uuid,bigint,uuid,text,jsonb,uuid) TO kitsnode_autobid_config_server;

-- Authorization stays scoped: running rules and unresolved attempts for this advertiser still block it.
CREATE OR REPLACE FUNCTION kitsnode_autobid_admin.authorize_managed_advertiser(p_actor uuid,p_session uuid,p_expires bigint,p_generation uuid,p_action text,p_input jsonb,p_operation uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;c kitsnode_autobid_admin.connections%rowtype;
 prior kitsnode_autobid_admin.operations%rowtype;review jsonb;material jsonb;result jsonb;evidence jsonb;
 ms bigint;deadline bigint;expiry timestamptz;generation uuid;bytes bytea;hex text;digest text;cid uuid;expected bigint;gate_off boolean;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_generation IS NULL OR p_action IS NULL OR p_action NOT IN('review','apply') OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input->>'mode' IS DISTINCT FROM 'authorize' THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR cardinality(registry.ids)<>1 OR registry.ids[1] IS DISTINCT FROM p_actor THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.present IS DISTINCT FROM true OR subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);
 IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 bytes:=sha256(convert_to('kitsnode-admin-registry','UTF8')||decode('00','hex')||convert_to('{"version":'||to_json(registry.version::text)::text||',"ids":'||array_to_json(registry.ids)::text||'}','UTF8'));
 bytes:=set_byte(set_byte(substring(bytes FROM 1 FOR 16),6,(get_byte(bytes,6)&15)|128),8,(get_byte(bytes,8)&63)|128);hex:=encode(bytes,'hex');
 generation:=(substr(hex,1,8)||'-'||substr(hex,9,4)||'-'||substr(hex,13,4)||'-'||substr(hex,17,4)||'-'||substr(hex,21,12))::uuid;
 IF generation<>p_generation THEN RETURN NULL;END IF;
 ms:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF p_action='apply' THEN
  IF p_operation IS NULL OR NOT(p_input ?& ARRAY['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest']) OR p_input-ARRAY['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest']<>'{}'::jsonb THEN RETURN NULL;END IF;
  IF p_input->'version' IS DISTINCT FROM '1'::jsonb OR p_input->>'registryVersion' IS DISTINCT FROM registry.version::text OR p_input->>'authorityGeneration' IS DISTINCT FROM generation::text OR jsonb_typeof(p_input->'expectedRevision') IS DISTINCT FROM 'number' OR p_input->>'expectedRevision' !~ '^[1-9][0-9]{0,15}$' OR jsonb_typeof(p_input->'reviewedAtMs') IS DISTINCT FROM 'number' OR p_input->>'reviewedAtMs' !~ '^[0-9]{1,16}$' OR jsonb_typeof(p_input->'expiresAtMs') IS DISTINCT FROM 'number' OR p_input->>'expiresAtMs' !~ '^[0-9]{1,16}$' OR jsonb_typeof(p_input->'reviewDigest') IS DISTINCT FROM 'string' OR p_input->>'reviewDigest' !~ '^[a-f0-9]{64}$' OR p_input->'readAllowed' IS DISTINCT FROM 'true'::jsonb OR p_input->'configureAllowed' IS DISTINCT FROM 'true'::jsonb OR p_input->'writeAllowed' IS DISTINCT FROM 'true'::jsonb THEN RETURN NULL;END IF;
  deadline:=(p_input->>'expiresAtMs')::bigint;
  IF (p_input->>'reviewedAtMs')::bigint>ms OR deadline<=ms OR deadline<=(p_input->>'reviewedAtMs')::bigint OR deadline-(p_input->>'reviewedAtMs')::bigint>120000 OR deadline>p_expires THEN RETURN NULL;END IF;
  material:=jsonb_build_object('actorId',p_actor,'sessionId',p_session,'actorExpiresAtMs',p_expires,'review',p_input-'reviewDigest');
  digest:=encode(sha256(convert_to(material::text,'UTF8')),'hex');
  IF p_input->>'reviewDigest' IS DISTINCT FROM digest THEN RETURN NULL;END IF;
  review:=p_input;expected:=(review->>'expectedRevision')::bigint;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,0));
 ELSE
  IF p_operation IS NOT NULL OR NOT(p_input ?& ARRAY['mode','connectionId','adAccountId','customerId','evidence']) OR p_input-ARRAY['mode','connectionId','adAccountId','customerId','evidence']<>'{}'::jsonb THEN RETURN NULL;END IF;
 END IF;
 IF jsonb_typeof(p_input->'connectionId') IS DISTINCT FROM 'string' OR p_input->>'connectionId' !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' OR jsonb_typeof(p_input->'customerId') IS DISTINCT FROM 'string' OR p_input->>'customerId' !~ '^[1-9][0-9]{0,15}$' OR jsonb_typeof(p_input->'adAccountId') IS DISTINCT FROM 'string' OR p_input->>'adAccountId' !~ '^[1-9][0-9]{0,15}$' THEN RETURN NULL;END IF;
 cid:=(p_input->>'connectionId')::uuid;evidence:=p_input->'evidence';
 IF jsonb_typeof(evidence) IS DISTINCT FROM 'object' OR NOT(evidence ?& ARRAY['reference','termsVersion','scope','expiresAt']) OR evidence-ARRAY['reference','termsVersion','scope','expiresAt']<>'{}'::jsonb OR jsonb_typeof(evidence->'reference') IS DISTINCT FROM 'string' OR length(btrim(evidence->>'reference')) NOT BETWEEN 1 AND 500 OR length(evidence->>'reference')>500 OR evidence->>'reference' ~ '[[:cntrl:]]' OR evidence->>'reference' IS DISTINCT FROM 'program-managed:existing-kitsnode-advertiser' OR evidence->>'termsVersion' IS DISTINCT FROM 'managed-autobid-standing-v1' OR evidence->>'scope' IS DISTINCT FROM 'AUTOBID_CONFIGURE_WRITE' OR jsonb_typeof(evidence->'expiresAt') IS DISTINCT FROM 'string' OR evidence->>'expiresAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN RETURN NULL;END IF;
 expiry:=(evidence->>'expiresAt')::timestamptz;
 IF evidence->>'expiresAt' IS DISTINCT FROM '9999-12-31T23:59:59.999Z' THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(cid::text,0));
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=cid FOR UPDATE;
 -- Expired authorization may be explicitly renewed here. Ordinary read and
 -- execution guards continue to reject it until this reviewed apply succeeds.
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM p_actor OR NOT c.active OR NOT c.read_allowed OR c.customer_id IS DISTINCT FROM p_input->>'customerId' OR c.ad_account_id IS DISTINCT FROM p_input->>'adAccountId' THEN RETURN NULL;END IF;
 -- Gate lock prevents new starts; row locks serialize concurrent stopped-rule
 -- edits and make all unresolved target attempts a hard authorization blocker.
 PERFORM id FROM kitsnode_autobid_execution.rules WHERE connection_id=cid ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT FROM kitsnode_autobid_execution.rules WHERE connection_id=cid AND running) OR EXISTS(SELECT FROM kitsnode_autobid_execution.attempts a WHERE (a.customer_id=c.customer_id OR a.rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=cid)) AND a.state IN('claimed','sending','consumed','paused','unconfirmed')) THEN RETURN NULL;END IF;
 IF p_action='apply' THEN
  SELECT * INTO prior FROM kitsnode_autobid_admin.operations WHERE id=p_operation;
  IF FOUND THEN
   IF prior.actor_id<>p_actor OR prior.session_id<>p_session OR prior.connection_id<>cid OR prior.kind<>'connection' OR prior.payload<>review OR c.revision::text IS DISTINCT FROM prior.result->>'revision' OR c.connection_generation::text IS DISTINCT FROM prior.result->>'connectionGeneration' OR c.delegation_generation::text IS DISTINCT FROM prior.result->>'delegationGeneration' OR NOT c.configure_allowed OR NOT c.write_allowed OR c.evidence_ref IS DISTINCT FROM evidence->>'reference' OR c.terms_version IS DISTINCT FROM evidence->>'termsVersion' OR c.delegation_scope IS DISTINCT FROM evidence->>'scope' OR c.delegation_expires_at IS DISTINCT FROM expiry OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
   RETURN prior.result||jsonb_build_object('replayed',true);
  END IF;
  IF expected<>c.revision OR review->>'connectionGeneration' IS DISTINCT FROM c.connection_generation::text OR review->>'delegationGeneration' IS DISTINCT FROM c.delegation_generation::text THEN RETURN NULL;END IF;
 ELSE
  ms:=floor(extract(epoch FROM clock_timestamp())*1000);deadline:=least(ms+120000,p_expires,floor(extract(epoch FROM expiry)*1000)::bigint);
  IF deadline<=ms THEN RETURN NULL;END IF;
  review:=jsonb_build_object('version',1,'mode','authorize','connectionId',cid,'expectedRevision',c.revision,'customerId',c.customer_id,'adAccountId',c.ad_account_id,'evidence',evidence,'readAllowed',true,'configureAllowed',true,'writeAllowed',true,'authorityGeneration',generation,'registryVersion',registry.version::text,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'reviewedAtMs',ms,'expiresAtMs',deadline);
  material:=jsonb_build_object('actorId',p_actor,'sessionId',p_session,'actorExpiresAtMs',p_expires,'review',review);
  IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
  RETURN review||jsonb_build_object('reviewDigest',encode(sha256(convert_to(material::text,'UTF8')),'hex'));
 END IF;
 UPDATE kitsnode_autobid_admin.connections SET revision=revision+1,connection_generation=gen_random_uuid(),delegation_generation=gen_random_uuid(),read_allowed=true,configure_allowed=true,write_allowed=true,evidence_ref=evidence->>'reference',terms_version=evidence->>'termsVersion',delegation_scope=evidence->>'scope',delegation_expires_at=expiry,updated_at=clock_timestamp() WHERE id=cid RETURNING * INTO c;
 result:=jsonb_build_object('ok',true,'mode','authorize','connectionId',cid,'revision',c.revision,'connectionGeneration',c.connection_generation,'delegationGeneration',c.delegation_generation,'replayed',false);
 INSERT INTO kitsnode_autobid_admin.operations(id,actor_id,session_id,connection_id,kind,payload,result) VALUES(p_operation,p_actor,p_session,cid,'connection',review,result);
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR expiry<=clock_timestamp() THEN RAISE EXCEPTION 'authority_expired';END IF;
 RETURN result;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.authorize_managed_advertiser(uuid,uuid,bigint,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.authorize_managed_advertiser(uuid,uuid,bigint,uuid,text,jsonb,uuid) TO kitsnode_autobid_config_server;

