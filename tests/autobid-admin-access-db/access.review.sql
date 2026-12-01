DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
-- Synthetic model only. Operational session/assignment/consent sources are not selected.
CREATE SCHEMA isolated_admin_access;
CREATE TABLE isolated_admin_access.actor(id uuid PRIMARY KEY,active boolean NOT NULL);
CREATE TABLE isolated_admin_access.session(id uuid PRIMARY KEY,actor uuid NOT NULL REFERENCES isolated_admin_access.actor,active boolean NOT NULL);
CREATE TABLE isolated_admin_access.scope(id uuid PRIMARY KEY,connection_active boolean NOT NULL,delegation_active boolean NOT NULL,running boolean NOT NULL DEFAULT false,version bigint NOT NULL DEFAULT 0);
CREATE TABLE isolated_admin_access.assignment(actor uuid NOT NULL REFERENCES isolated_admin_access.actor,scope uuid NOT NULL REFERENCES isolated_admin_access.scope,active boolean NOT NULL,permissions text[] NOT NULL,PRIMARY KEY(actor,scope));
-- All operations and revocations lock scope then assignment, keeping the
-- authorization decision and mutation in the same transaction.
CREATE FUNCTION isolated_admin_access.operate(p_actor uuid,p_session uuid,p_scope uuid,p_action text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s isolated_admin_access.scope%rowtype; a isolated_admin_access.assignment%rowtype; p text;
BEGIN
 p:=CASE p_action WHEN 'view' THEN 'read' WHEN 'save' THEN 'configure' WHEN 'start' THEN 'start' WHEN 'stop' THEN 'stop' WHEN 'report' THEN 'report' ELSE NULL END;
 IF p IS NULL THEN RETURN jsonb_build_object('ok',false);END IF;
 PERFORM 1 FROM isolated_admin_access.actor WHERE id=p_actor AND active FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('ok',false);END IF;
 PERFORM 1 FROM isolated_admin_access.session WHERE id=p_session AND actor=p_actor AND active FOR SHARE;IF NOT FOUND THEN RETURN jsonb_build_object('ok',false);END IF;
 SELECT * INTO s FROM isolated_admin_access.scope WHERE id=p_scope FOR UPDATE;IF NOT FOUND THEN RETURN jsonb_build_object('ok',false);END IF;
 SELECT * INTO a FROM isolated_admin_access.assignment WHERE actor=p_actor AND scope=p_scope FOR UPDATE;IF NOT FOUND OR NOT a.active THEN RETURN jsonb_build_object('ok',false);END IF;
 IF p_action<>'stop' AND (NOT s.connection_active OR NOT s.delegation_active OR NOT(p=ANY(a.permissions))) THEN RETURN jsonb_build_object('ok',false);END IF;
 IF p_action='start' THEN UPDATE isolated_admin_access.scope SET running=true,version=version+1 WHERE id=p_scope;
 ELSIF p_action='stop' THEN UPDATE isolated_admin_access.scope SET running=false,version=version+1 WHERE id=p_scope; END IF;
 RETURN jsonb_build_object('ok',true);
END $$;
CREATE FUNCTION isolated_admin_access.revoke_delegation(p_scope uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN UPDATE isolated_admin_access.scope SET delegation_active=false,running=false,version=version+1 WHERE id=p_scope;END $$;
CREATE FUNCTION isolated_admin_access.unassign(p_actor uuid,p_scope uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM 1 FROM isolated_admin_access.scope WHERE id=p_scope FOR UPDATE; UPDATE isolated_admin_access.assignment SET active=false WHERE actor=p_actor AND scope=p_scope; UPDATE isolated_admin_access.scope SET running=false,version=version+1 WHERE id=p_scope;END $$;
