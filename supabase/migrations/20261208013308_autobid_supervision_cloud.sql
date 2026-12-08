-- Shared historical observations only. No execution, provider or profile mutations.
CREATE TABLE kitsnode_autobid_admin.supervision_documents (
 connection_id uuid NOT NULL REFERENCES kitsnode_autobid_admin.connections(id),
 generation uuid NOT NULL, producer_id uuid NOT NULL, document_key text NOT NULL,
 actor_id uuid NOT NULL, content text NOT NULL, digest text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(connection_id,generation,producer_id,document_key),
 CHECK(length(document_key)<=180 AND octet_length(content)<=4194304 AND digest ~ '^[a-f0-9]{64}$')
);
ALTER TABLE kitsnode_autobid_admin.supervision_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kitsnode_autobid_admin.supervision_documents FROM PUBLIC,anon,authenticated,service_role,kitsnode_autobid_config_server;
CREATE INDEX supervision_documents_recent ON kitsnode_autobid_admin.supervision_documents(connection_id,generation,updated_at DESC);
CREATE FUNCTION kitsnode_autobid_admin.supervision_documents(p_actor uuid,p_session uuid,p_expires bigint,p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='10s' AS $$
DECLARE registry record; subject record; blocks record; c kitsnode_autobid_admin.connections%rowtype;
 action text:=p->>'action'; item jsonb; items jsonb; cid uuid; producer uuid; key text; body text;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR action IS NULL OR action NOT IN('push','list','read') OR octet_length(p::text)>4400000 THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR cardinality(registry.ids)<>1 OR registry.ids[1] IS DISTINCT FROM p_actor THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);
 IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 cid:=(p->>'connectionId')::uuid;
 SELECT * INTO c FROM kitsnode_autobid_admin.lock_connection(cid);
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM p_actor OR NOT c.active OR NOT c.read_allowed OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
 IF action='push' THEN
  IF p->>'generation' IS DISTINCT FROM c.delegation_generation::text THEN RETURN NULL;END IF;
  IF jsonb_typeof(p->'documents') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'documents') NOT BETWEEN 1 AND 16 THEN RETURN NULL;END IF;
  producer:=(p->>'producerId')::uuid;IF producer IS NULL THEN RETURN NULL;END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p->'documents') LOOP
   key:=item->>'key';body:=item->>'content';
   IF key IS NULL OR body IS NULL OR octet_length(body)>4194304 OR key !~ '^(업체정보\.json|설정/저장설정\.json|운영일정/시간표\.json|보고서/[0-9]{4}-[0-9]{2}-[0-9]{2}\.(json|md)|실행기록/[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]{1,16}-[a-f0-9-]{36})?\.json|실행기록/노출관측/[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-f0-9-]{36}\.json)$' THEN RAISE EXCEPTION 'invalid_document';END IF;
   INSERT INTO kitsnode_autobid_admin.supervision_documents(connection_id,generation,producer_id,document_key,actor_id,content,digest)
   VALUES(c.id,c.delegation_generation,producer,key,p_actor,body,encode(sha256(convert_to(body,'UTF8')),'hex'))
   ON CONFLICT(connection_id,generation,producer_id,document_key) DO UPDATE SET content=excluded.content,digest=excluded.digest,updated_at=clock_timestamp()
   WHERE supervision_documents.digest<>excluded.digest;
  END LOOP;
  items:=jsonb_build_object('saved',jsonb_array_length(p->'documents'));
 ELSIF action='list' THEN
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(x.item ORDER BY x.updated_at DESC,x.producer_id,x.document_key),'[]'::jsonb)) INTO items
  FROM (SELECT d.updated_at,d.producer_id,d.document_key,jsonb_build_object('producerId',d.producer_id,'key',d.document_key,'updatedAt',d.updated_at) AS item
  FROM kitsnode_autobid_admin.supervision_documents d WHERE d.connection_id=c.id AND d.generation=c.delegation_generation AND d.document_key ~ '^보고서/[0-9-]{10}\.json$'
  ORDER BY d.updated_at DESC,d.producer_id,d.document_key LIMIT 30) x;
 ELSE
  SELECT jsonb_build_object('content',d.content,'key',d.document_key,'producerId',d.producer_id) INTO items FROM kitsnode_autobid_admin.supervision_documents d
  WHERE d.connection_id=c.id AND d.generation=c.delegation_generation AND d.producer_id=(p->>'producerId')::uuid AND d.document_key=p->>'key';
  IF NOT FOUND THEN RETURN NULL;END IF;
 END IF;
 IF NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'supervision_authority_expired';END IF;
 RETURN jsonb_build_object('ok',true,'generation',c.delegation_generation)||items;
END;
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.supervision_documents(uuid,uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.supervision_documents(uuid,uuid,bigint,jsonb) TO kitsnode_autobid_config_server;
