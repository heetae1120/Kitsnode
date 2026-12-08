-- Standing program association. The original temporary authorization helper and receipt remain intact.
-- Separate add-on: preserve the installed read-only enrollment function/receipt.
-- Local authorization is reviewed explicitly; provider OWNER/MASTER access is
-- checked by the server before both review and apply, never inferred by SQL.
CREATE FUNCTION kitsnode_autobid_admin.authorize_standing_connection(p_actor uuid,p_session uuid,p_expires bigint,p_generation uuid,p_action text,p_input jsonb,p_operation uuid DEFAULT NULL) RETURNS jsonb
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
 SELECT NOT enabled INTO gate_off FROM kitsnode_autobid_execution.gate WHERE singleton FOR SHARE;
 IF gate_off IS DISTINCT FROM true THEN RETURN NULL;END IF;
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
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.authorize_standing_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.authorize_standing_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid) TO kitsnode_autobid_config_server;

-- Remove only the program's old deadline from already approved active bindings.
-- This preserves account ownership, rights, generations and explicit disconnects.
UPDATE kitsnode_autobid_admin.connections
SET evidence_ref='program-managed:existing-kitsnode-advertiser',
    terms_version='managed-autobid-standing-v1',
    delegation_expires_at='9999-12-31T23:59:59.999Z'::timestamptz,
    updated_at=clock_timestamp()
WHERE active AND read_allowed AND configure_allowed AND write_allowed
  AND terms_version='managed-autobid-v1' AND delegation_scope='AUTOBID_CONFIGURE_WRITE'
  AND owner_id IN(SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects);
