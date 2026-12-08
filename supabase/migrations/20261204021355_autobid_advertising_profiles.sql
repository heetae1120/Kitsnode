-- Private server-only named settings. No provider call or execution start.
CREATE FUNCTION kitsnode_autobid_admin.valid_advertising_profile_data(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s jsonb;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-ARRAY['name','settings','representativeKeyword','searchSurface','device','schedule']<>'{}'::jsonb OR NOT(p ?& ARRAY['name','settings','representativeKeyword','searchSurface','device','schedule']) OR NOT kitsnode_autobid_admin.valid_settings(p->'settings') THEN RETURN false;END IF;
 IF jsonb_typeof(p->'name') IS DISTINCT FROM 'string' OR length(p->>'name') NOT BETWEEN 1 AND 80 OR p->>'name'<>btrim(p->>'name') OR p->>'name' ~ '[[:cntrl:]]' OR p->>'searchSurface' NOT IN('shopping','integrated') OR jsonb_typeof(p->'searchSurface') IS DISTINCT FROM 'string' OR p->>'device' NOT IN('pc','mobile','both') OR jsonb_typeof(p->'device') IS DISTINCT FROM 'string' THEN RETURN false;END IF;
 IF p->'representativeKeyword'<>'null'::jsonb AND (jsonb_typeof(p->'representativeKeyword') IS DISTINCT FROM 'string' OR length(p->>'representativeKeyword') NOT BETWEEN 1 AND 100 OR p->>'representativeKeyword'<>btrim(p->>'representativeKeyword') OR p->>'representativeKeyword' ~ '[[:cntrl:]]') THEN RETURN false;END IF;
 s:=p->'schedule';IF jsonb_typeof(s) IS DISTINCT FROM 'object' OR s-ARRAY['mode','startDate','endDate','endAction']<>'{}'::jsonb OR NOT(s ?& ARRAY['mode','startDate','endDate','endAction']) OR jsonb_typeof(s->'endAction') IS DISTINCT FROM 'string' OR s->>'endAction' NOT IN('bid_only','stop_ad') THEN RETURN false;END IF;
 IF s->>'mode'='weekly' THEN RETURN s->'startDate'='null'::jsonb AND s->'endDate'='null'::jsonb;END IF;
 IF s->>'mode' IS DISTINCT FROM 'dated' OR jsonb_typeof(s->'startDate') IS DISTINCT FROM 'string' OR jsonb_typeof(s->'endDate') IS DISTINCT FROM 'string' OR s->>'startDate'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR s->>'endDate'!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false;END IF;
 RETURN to_char((s->>'startDate')::date,'YYYY-MM-DD')=s->>'startDate' AND to_char((s->>'endDate')::date,'YYYY-MM-DD')=s->>'endDate' AND s->>'startDate'<=s->>'endDate';
EXCEPTION WHEN OTHERS THEN RETURN false;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.valid_advertising_profile_data(jsonb) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE TABLE kitsnode_autobid_admin.advertising_profiles (
 id uuid PRIMARY KEY,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE CASCADE,
 generation uuid NOT NULL,
 campaign_id text NOT NULL CHECK(campaign_id ~ '^cmp-[A-Za-z0-9-]{1,100}$'),
 group_id text NOT NULL CHECK(group_id ~ '^grp-[A-Za-z0-9-]{1,100}$'),
 product_id text NOT NULL CHECK(product_id ~ '^nad-[A-Za-z0-9-]{1,100}$'),
 revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 data jsonb NOT NULL CHECK(kitsnode_autobid_admin.valid_advertising_profile_data(data)),
 selected boolean NOT NULL DEFAULT false,
 deleted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(NOT selected OR deleted_at IS NULL)
);
CREATE INDEX advertising_profiles_scope ON kitsnode_autobid_admin.advertising_profiles(connection_id,generation,group_id,product_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX advertising_profiles_one_selected ON kitsnode_autobid_admin.advertising_profiles(connection_id,generation,group_id) WHERE selected AND deleted_at IS NULL;
CREATE TABLE kitsnode_autobid_admin.advertising_profile_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL, session_id uuid NOT NULL,
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id) ON DELETE CASCADE,
 profile_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.advertising_profiles(id),
 action text NOT NULL CHECK(action IN('save','duplicate','delete','select')),
 request jsonb NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE kitsnode_autobid_admin.advertising_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitsnode_autobid_admin.advertising_profile_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.advertising_profiles,kitsnode_autobid_admin.advertising_profile_history FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.advertising_profile_json(p kitsnode_autobid_admin.advertising_profiles) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT p.data||jsonb_build_object('id',p.id,'revision',p.revision,'selected',p.selected,'createdAt',p.created_at,'updatedAt',p.updated_at)
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.advertising_profile_json(kitsnode_autobid_admin.advertising_profiles) FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;

CREATE FUNCTION kitsnode_autobid_admin.advertising_profiles(p_actor uuid,p_session uuid,p_expires bigint,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record;subject record;blocks record;owner uuid;
 c kitsnode_autobid_admin.connections%rowtype;t kitsnode_autobid_admin.product_targets%rowtype;
 row kitsnode_autobid_admin.advertising_profiles%rowtype;prior kitsnode_autobid_admin.advertising_profile_history%rowtype;
 connection uuid;campaign text;grp text;product text;action text;pid uuid;operation uuid;
 expected bigint;out_revision bigint;draft_revision bigint;payload jsonb;result jsonb;items jsonb;selected_id uuid;extra text[];
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
 action:=p->>'action';connection:=(p->>'connectionId')::uuid;campaign:=p->>'campaignId';grp:=p->>'groupId';product:=p->>'productId';
 IF connection IS NULL THEN RETURN NULL;END IF;
 IF action<>'overview' AND (campaign IS NULL OR grp IS NULL OR product IS NULL OR campaign!~'^cmp-[A-Za-z0-9-]{1,100}$' OR grp!~'^grp-[A-Za-z0-9-]{1,100}$' OR product!~'^nad-[A-Za-z0-9-]{1,100}$') THEN RETURN NULL;END IF;
 IF action='overview' THEN
  IF p-ARRAY['action','connectionId']<>'{}'::jsonb OR NOT(p ?& ARRAY['action','connectionId']) THEN RETURN NULL;END IF;
 ELSIF action='list' THEN extra:=ARRAY[]::text[];
 ELSIF action='read' THEN extra:=ARRAY['profileId'];
 ELSIF action='save' THEN extra:=ARRAY['profileId','generation','operationId','expectedRevision','data'];
 ELSIF action='duplicate' THEN extra:=ARRAY['profileId','generation','operationId','expectedRevision','newProfileId','name'];
 ELSIF action IN('select','delete') THEN extra:=ARRAY['profileId','generation','operationId','expectedRevision'];
 ELSE RETURN NULL;END IF;
 IF action<>'overview' AND (p-(ARRAY['action','connectionId','campaignId','groupId','productId']||extra)<>'{}'::jsonb OR NOT(p ?& (ARRAY['action','connectionId','campaignId','groupId','productId']||extra))) THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR NOT(p_actor=ANY(registry.ids)) THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);
 IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kitsnode_autobid_admin.connections WHERE id=connection;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF owner IS NOT NULL AND owner<>p_actor THEN
  SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(owner);
  IF subject.healthy IS DISTINCT FROM true THEN RETURN NULL;END IF;
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(owner);
  IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 END IF;
 -- Same connection lock as execution preparation/start: selection cannot race a start.
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(connection);
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM owner OR NOT c.active OR NOT c.read_allowed OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
 IF action='overview' THEN
  SELECT coalesce(jsonb_agg(kitsnode_autobid_admin.advertising_profile_json(s)||jsonb_build_object('campaignId',s.campaign_id,'groupId',s.group_id,'productId',s.product_id) ORDER BY s.campaign_id,s.group_id,s.created_at,s.id),'[]'::jsonb) INTO items FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.connection_id=c.id AND s.generation=c.delegation_generation AND s.deleted_at IS NULL;
  IF jsonb_array_length(items)>500 OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
  RETURN jsonb_build_object('ok',true,'generation',c.delegation_generation,'items',items);
 END IF;
 SELECT * INTO t FROM kitsnode_autobid_admin.product_targets WHERE connection_id=c.id AND product_id=product AND campaign_id=campaign AND group_id=grp AND active AND connection_generation=c.connection_generation AND delegation_generation=c.delegation_generation AND verified_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF action='list' THEN
  SELECT coalesce(jsonb_agg(kitsnode_autobid_admin.advertising_profile_json(s) ORDER BY s.created_at,s.id),'[]'::jsonb) INTO items FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.connection_id=c.id AND s.generation=c.delegation_generation AND s.campaign_id=campaign AND s.group_id=grp AND s.product_id=product AND s.deleted_at IS NULL;
  SELECT s.id INTO selected_id FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.connection_id=c.id AND s.generation=c.delegation_generation AND s.campaign_id=campaign AND s.group_id=grp AND s.product_id=product AND s.selected AND s.deleted_at IS NULL;
  IF jsonb_array_length(items)>100 OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() THEN RETURN NULL;END IF;
  RETURN jsonb_build_object('ok',true,'generation',c.delegation_generation,'items',items,'selectedProfileId',selected_id);
 END IF;
 pid:=(p->>'profileId')::uuid;IF pid IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO row FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.id=pid AND s.connection_id=c.id AND s.generation=c.delegation_generation AND s.campaign_id=campaign AND s.group_id=grp AND s.product_id=product FOR UPDATE;
 IF action='read' THEN
  IF row.id IS NULL OR row.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','not_found');END IF;
  IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() THEN RETURN NULL;END IF;
  RETURN jsonb_build_object('ok',true,'generation',c.delegation_generation,'item',kitsnode_autobid_admin.advertising_profile_json(row),'revision',row.revision,'draftRevision',NULL,'replayed',false);
 END IF;
 IF (p->>'generation')::uuid IS DISTINCT FROM c.delegation_generation OR p->>'expectedRevision'!~'^(0|[1-9][0-9]{0,15})$' THEN RETURN NULL;END IF;
 operation:=(p->>'operationId')::uuid;expected:=(p->>'expectedRevision')::bigint;
 IF operation IS NULL OR expected>=9007199254740991 THEN RETURN NULL;END IF;
 -- Idempotency is scoped to actor/session/exact payload, including the target hierarchy.
 PERFORM pg_advisory_xact_lock(hashtextextended(operation::text,0));
 SELECT * INTO prior FROM kitsnode_autobid_admin.advertising_profile_history h WHERE h.operation_id=operation;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.session_id<>p_session OR prior.connection_id<>c.id OR prior.request<>p THEN RETURN jsonb_build_object('ok',false,'reason','operation_conflict');END IF;
  RETURN prior.result||jsonb_build_object('replayed',true);
 END IF;
 IF (row.id IS NULL AND (action<>'save' OR expected<>0)) OR row.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'reason','not_found');END IF;
 IF row.id IS NOT NULL AND row.revision<>expected THEN RETURN jsonb_build_object('ok',false,'reason','version_conflict');END IF;
 -- Edits/deletion/selection of saved profiles do not mutate a running group.
 PERFORM r.id FROM kitsnode_autobid_execution.rules r WHERE r.connection_id=c.id AND r.group_id=grp ORDER BY r.id FOR UPDATE;
 IF EXISTS(SELECT FROM kitsnode_autobid_execution.rules r WHERE r.connection_id=c.id AND r.group_id=grp AND r.running) THEN RETURN jsonb_build_object('ok',false,'reason','group_running');END IF;
 IF EXISTS(SELECT FROM kitsnode_autobid_execution.attempts a JOIN kitsnode_autobid_execution.rules r ON r.id=a.rule_id WHERE r.connection_id=c.id AND r.group_id=grp AND a.state IN('claimed','sending','consumed','paused','unconfirmed')) THEN RETURN jsonb_build_object('ok',false,'reason','group_unresolved');END IF;
 IF (action IN('save','duplicate') AND row.id IS NULL) OR action='duplicate' THEN
  IF (SELECT count(*) FROM kitsnode_autobid_admin.advertising_profiles s WHERE s.connection_id=c.id AND s.generation=c.delegation_generation AND s.group_id=grp AND s.deleted_at IS NULL)>=100 THEN RETURN jsonb_build_object('ok',false,'reason','profile_limit');END IF;
 END IF;
 IF action='save' THEN
  payload:=p->'data';
  IF NOT kitsnode_autobid_admin.valid_advertising_profile_data(payload) THEN RETURN NULL;END IF;
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR payload-ARRAY['name','settings','representativeKeyword','searchSurface','device','schedule']<>'{}'::jsonb OR NOT(payload ?& ARRAY['name','settings','representativeKeyword','searchSurface','device','schedule']) OR NOT kitsnode_autobid_admin.valid_settings(payload->'settings') OR length(payload->>'name') NOT BETWEEN 1 AND 80 OR payload->>'name'<>btrim(payload->>'name') OR payload->>'searchSurface' NOT IN('shopping','integrated') OR payload->>'device' NOT IN('pc','mobile','both') OR jsonb_typeof(payload->'schedule') IS DISTINCT FROM 'object' THEN RETURN NULL;END IF;
  IF payload->'representativeKeyword'<>'null'::jsonb AND (jsonb_typeof(payload->'representativeKeyword') IS DISTINCT FROM 'string' OR length(payload->>'representativeKeyword') NOT BETWEEN 1 AND 100 OR payload->>'representativeKeyword'<>btrim(payload->>'representativeKeyword')) THEN RETURN NULL;END IF;
  IF row.id IS NULL THEN
   INSERT INTO kitsnode_autobid_admin.advertising_profiles(id,connection_id,generation,campaign_id,group_id,product_id,revision,data) VALUES(pid,c.id,c.delegation_generation,campaign,grp,product,1,payload) RETURNING * INTO row;
  ELSE
   UPDATE kitsnode_autobid_admin.advertising_profiles s SET data=payload,revision=s.revision+1,updated_at=clock_timestamp(),selected=false WHERE s.id=pid RETURNING * INTO row;
  END IF;
 ELSIF action='duplicate' THEN
  IF length(p->>'name') NOT BETWEEN 1 AND 80 OR p->>'name'<>btrim(p->>'name') OR (p->>'newProfileId')::uuid IS NULL OR p->>'newProfileId'=p->>'profileId' THEN RETURN NULL;END IF;
  INSERT INTO kitsnode_autobid_admin.advertising_profiles(id,connection_id,generation,campaign_id,group_id,product_id,revision,data) VALUES((p->>'newProfileId')::uuid,c.id,c.delegation_generation,campaign,grp,product,1,row.data||jsonb_build_object('name',p->>'name')) RETURNING * INTO row;
 ELSIF action='delete' THEN
  UPDATE kitsnode_autobid_admin.advertising_profiles s SET deleted_at=clock_timestamp(),selected=false,revision=s.revision+1,updated_at=clock_timestamp() WHERE s.id=pid RETURNING * INTO row;
 ELSIF action='select' THEN
  -- No provider writes. Applying into the existing draft preserves its guarded start path.
  -- The HTTP composition additionally blocks legacy model starts for selected profiles.
  UPDATE kitsnode_autobid_admin.advertising_profiles s SET selected=false,revision=s.revision+1,updated_at=clock_timestamp() WHERE s.connection_id=c.id AND s.generation=c.delegation_generation AND s.group_id=grp AND s.selected AND s.id<>pid;
  UPDATE kitsnode_autobid_admin.advertising_profiles s SET selected=true,revision=s.revision+1,updated_at=clock_timestamp() WHERE s.id=pid RETURNING * INTO row;
  INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES(c.id,product,c.delegation_generation,1,row.data->'settings') ON CONFLICT(connection_id,product_id) DO UPDATE SET generation=excluded.generation,revision=CASE WHEN product_drafts.generation=excluded.generation THEN product_drafts.revision+1 ELSE 1 END,settings=excluded.settings,updated_at=clock_timestamp() RETURNING revision INTO draft_revision;
 END IF;
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() OR t.verified_until<=clock_timestamp() THEN RAISE EXCEPTION 'profile_authority_expired';END IF;
 out_revision:=row.revision;
 result:=jsonb_build_object('ok',true,'generation',c.delegation_generation,'item',CASE WHEN action='delete' THEN NULL ELSE kitsnode_autobid_admin.advertising_profile_json(row) END,'revision',out_revision,'draftRevision',draft_revision,'replayed',false);
 INSERT INTO kitsnode_autobid_admin.advertising_profile_history(operation_id,actor_id,session_id,connection_id,profile_id,action,request,result) VALUES(operation,p_actor,p_session,c.id,row.id,action,p,result);
 RETURN result;
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.advertising_profiles(uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.advertising_profiles(uuid,uuid,bigint,jsonb) TO kitsnode_autobid_config_server;
