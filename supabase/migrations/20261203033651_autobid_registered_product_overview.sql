-- Private read-only index for the selected connection. No bid or rule writes.
CREATE FUNCTION kitsnode_autobid_admin.registered_product_overview(p_actor uuid,p_session uuid,p_expires bigint,p_connection uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='5s' AS $$
DECLARE registry record;subject record;blocks record;c kitsnode_autobid_admin.connections%rowtype;items jsonb;owner uuid;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_expires IS NULL OR p_connection IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO registry FROM kitsnode_autobid_admin.lock_registry();
 IF registry.ready IS DISTINCT FROM true OR cardinality(registry.ids)<>1 OR registry.ids[1] IS DISTINCT FROM p_actor THEN RETURN NULL;END IF;
 SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(p_actor);
 IF subject.healthy IS DISTINCT FROM true OR NOT kitsnode_autobid_admin.lock_session(p_actor,p_session,p_expires) THEN RETURN NULL;END IF;
 SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(p_actor);
 IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 SELECT owner_id INTO owner FROM kitsnode_autobid_admin.connections WHERE id=p_connection;
 IF NOT FOUND OR owner IS NULL THEN RETURN NULL;END IF;
 IF owner<>p_actor THEN
  SELECT * INTO subject FROM kitsnode_autobid_admin.lock_subject(owner);
  IF subject.healthy IS DISTINCT FROM true THEN RETURN NULL;END IF;
  SELECT * INTO blocks FROM kitsnode_autobid_admin.lock_lifecycle(owner);
  IF blocks.legacy_blocked IS DISTINCT FROM false OR blocks.current_blocked IS DISTINCT FROM false THEN RETURN NULL;END IF;
 END IF;
 SELECT * INTO c FROM kitsnode_autobid_admin.connections WHERE id=p_connection FOR SHARE;
 IF NOT FOUND OR c.owner_id IS DISTINCT FROM owner OR NOT c.active OR NOT c.read_allowed OR c.delegation_expires_at<=clock_timestamp() OR kitsnode_autobid_admin.subject_health(c.owner_id) IS DISTINCT FROM true OR kitsnode_autobid_admin.lifecycle_blocked(c.owner_id) IS DISTINCT FROM false THEN RETURN NULL;END IF;
 WITH registered AS (
  SELECT product_id FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=c.id AND generation=c.delegation_generation
  UNION SELECT product_id FROM kitsnode_autobid_execution.rules WHERE connection_id=c.id AND customer_id=c.customer_id
 ), selected AS (
  SELECT jsonb_build_object('productId',i.product_id,'campaignId',coalesce(t.campaign_id,r.campaign_id),'groupId',coalesce(t.group_id,r.group_id),'settings',d.settings) AS item,i.product_id
  FROM registered i
  LEFT JOIN kitsnode_autobid_admin.product_drafts d ON d.connection_id=c.id AND d.product_id=i.product_id AND d.generation=c.delegation_generation
  LEFT JOIN kitsnode_autobid_admin.product_targets t ON t.connection_id=c.id AND t.product_id=i.product_id AND t.active AND t.connection_generation=c.connection_generation AND t.delegation_generation=c.delegation_generation
  LEFT JOIN kitsnode_autobid_execution.rules r ON r.connection_id=c.id AND r.product_id=i.product_id AND r.customer_id=c.customer_id
  ORDER BY i.product_id LIMIT 1001
 ) SELECT coalesce(jsonb_agg(item ORDER BY product_id),'[]'::jsonb) INTO items FROM selected;
 IF jsonb_array_length(items)>1000 OR NOT kitsnode_autobid_admin.session_active(p_actor,p_session,p_expires) OR c.delegation_expires_at<=clock_timestamp() THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('ok',true,'items',items);
END
$$;
REVOKE ALL ON FUNCTION kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid) TO kitsnode_autobid_config_server;
