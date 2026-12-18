-- EXPERIMENTAL. ONLY empty disposable local PostgreSQL. NOT A MIGRATION.
-- Uses the pre-existing local review schema and role admin_write_tester.
-- The planned admin Auth and membership DB are isolated from the existing
-- Kitsnode source project. No source DB cross-project FK/transaction exists.
-- Security-definer owner in the test is PostgreSQL superuser. Production must
-- replace it with a dedicated, tightly scoped NOLOGIN owner and verify all
-- grants, RLS, function ownership, JWT issuer and session controls separately.
-- The caller is a trusted server role; never give browser roles execution.
CREATE SCHEMA advertiser_admin_write_review;
REVOKE ALL ON SCHEMA advertiser_admin_write_review FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA advertiser_admin_write_review TO admin_write_tester;
CREATE UNIQUE INDEX review_invite_token_unique ON advertiser_admin_review.invitations(token_hash);

CREATE FUNCTION advertiser_admin_write_review.actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor_id uuid;
BEGIN
  actor_id:=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor_id) THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501'; END IF;
  RETURN actor_id;
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE='42501';
END $$;
CREATE FUNCTION advertiser_admin_write_review.lock_owner(cid uuid, actor_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM 1 FROM advertiser_admin_review.companies c WHERE c.id=cid AND c.status='active' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM advertiser_admin_review.memberships m WHERE m.company_id=cid AND m.user_id=actor_id AND m.status='active' AND m.role='owner') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
END $$;
CREATE FUNCTION advertiser_admin_write_review.audit(cid uuid, actor_id uuid, action_name text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  INSERT INTO advertiser_admin_review.audit_events(id,company_id,actor_user_id,action,outcome)
  VALUES(gen_random_uuid(),cid,actor_id,action_name,'success');
$$;
CREATE FUNCTION advertiser_admin_write_review.create_company(company_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid uuid:=advertiser_admin_write_review.actor(); cid uuid:=gen_random_uuid();
BEGIN
  IF company_name IS NULL OR length(trim(company_name)) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid'; END IF;
  INSERT INTO advertiser_admin_review.companies(id,name,status) VALUES(cid,trim(company_name),'active');
  INSERT INTO advertiser_admin_review.memberships(company_id,user_id,role,status,can_read_ads,can_read_inventory) VALUES(cid,uid,'owner','active',true,true);
  PERFORM advertiser_admin_write_review.audit(cid,uid,'company.created');
  RETURN cid;
END $$;
CREATE FUNCTION advertiser_admin_write_review.create_invite(cid uuid, mail text, requested_role text, digest bytea) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid uuid:=advertiser_admin_write_review.actor(); iid uuid:=gen_random_uuid();
BEGIN
  IF cid IS NULL OR mail IS NULL OR length(mail)>254 OR mail !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR requested_role NOT IN ('owner','ads','inventory','viewer') OR digest IS NULL OR octet_length(digest)<>32 THEN RAISE EXCEPTION 'invalid'; END IF;
  PERFORM advertiser_admin_write_review.lock_owner(cid,uid);
  INSERT INTO advertiser_admin_review.invitations(id,company_id,email,proposed_role,token_hash,invited_by,expires_at) VALUES(iid,cid,lower(trim(mail)),requested_role,digest,uid,clock_timestamp()+interval '7 days');
  PERFORM advertiser_admin_write_review.audit(cid,uid,'invitation.created');
  RETURN iid;
END $$;
CREATE FUNCTION advertiser_admin_write_review.accept_invite(digest bytea) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid uuid:=advertiser_admin_write_review.actor(); mail text:=lower(nullif(current_setting('request.jwt.claim.email',true),'')); cid uuid; invite advertiser_admin_review.invitations%ROWTYPE;
BEGIN
  IF digest IS NULL OR octet_length(digest)<>32 OR mail IS NULL THEN RAISE EXCEPTION 'invalid invitation' USING ERRCODE='42501'; END IF;
  SELECT i.company_id INTO cid FROM advertiser_admin_review.invitations i WHERE i.token_hash=digest;
  IF cid IS NULL THEN RAISE EXCEPTION 'invalid invitation' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM advertiser_admin_review.companies c WHERE c.id=cid AND c.status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid invitation' USING ERRCODE='42501'; END IF;
  SELECT * INTO invite FROM advertiser_admin_review.invitations i WHERE i.token_hash=digest AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR invite.email<>mail OR invite.proposed_role NOT IN ('owner','ads','inventory','viewer') THEN RAISE EXCEPTION 'invalid invitation' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM advertiser_admin_review.memberships m WHERE m.company_id=cid AND m.user_id=uid) THEN RAISE EXCEPTION 'membership exists' USING ERRCODE='23505'; END IF;
  INSERT INTO advertiser_admin_review.memberships(company_id,user_id,role,status,can_read_ads,can_read_inventory,can_edit_inventory,can_edit_shared_calendar)
  VALUES(cid,uid,invite.proposed_role,'active',invite.proposed_role IN ('owner','ads'),invite.proposed_role IN ('owner','inventory'),false,false);
  UPDATE advertiser_admin_review.invitations SET consumed_at=clock_timestamp() WHERE id=invite.id;
  PERFORM advertiser_admin_write_review.audit(cid,uid,'invitation.accepted');
  RETURN cid;
END $$;
CREATE FUNCTION advertiser_admin_write_review.list_members(cid uuid)
RETURNS TABLE(user_id uuid,role text,status text,can_read_ads boolean,can_read_inventory boolean,can_edit_inventory boolean,can_edit_shared_calendar boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid uuid:=advertiser_admin_write_review.actor();
BEGIN
  PERFORM advertiser_admin_write_review.lock_owner(cid,uid);
  RETURN QUERY SELECT m.user_id,m.role,m.status,m.can_read_ads,m.can_read_inventory,m.can_edit_inventory,m.can_edit_shared_calendar FROM advertiser_admin_review.memberships m WHERE m.company_id=cid ORDER BY m.user_id;
END $$;
CREATE FUNCTION advertiser_admin_write_review.set_member(cid uuid,target uuid,new_role text,new_status text,read_ads boolean,read_stock boolean,edit_stock boolean,edit_calendar boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid uuid:=advertiser_admin_write_review.actor(); member advertiser_admin_review.memberships%ROWTYPE;
BEGIN
  IF cid IS NULL OR target IS NULL OR new_role NOT IN ('owner','ads','inventory','viewer') OR new_status NOT IN ('active','suspended','removed') OR read_ads IS NULL OR read_stock IS NULL OR edit_stock IS NULL OR edit_calendar IS NULL OR (edit_stock AND NOT read_stock) OR (new_role='viewer' AND (edit_stock OR edit_calendar)) THEN RAISE EXCEPTION 'invalid'; END IF;
  PERFORM advertiser_admin_write_review.lock_owner(cid,uid);
  SELECT * INTO member FROM advertiser_admin_review.memberships m WHERE m.company_id=cid AND m.user_id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE='42501'; END IF;
  IF member.role='owner' AND member.status='active' AND (new_role<>'owner' OR new_status<>'active') AND (SELECT count(*) FROM advertiser_admin_review.memberships m WHERE m.company_id=cid AND m.status='active' AND m.role='owner')<=1 THEN RAISE EXCEPTION 'last owner' USING ERRCODE='42501'; END IF;
  UPDATE advertiser_admin_review.memberships SET role=new_role,status=new_status,can_read_ads=read_ads,can_read_inventory=read_stock,can_edit_inventory=edit_stock,can_edit_shared_calendar=edit_calendar WHERE company_id=cid AND user_id=target;
  PERFORM advertiser_admin_write_review.audit(cid,uid,'membership.updated');
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA advertiser_admin_write_review FROM PUBLIC,anon,authenticated,admin_write_tester;
GRANT EXECUTE ON FUNCTION advertiser_admin_write_review.create_company(text),advertiser_admin_write_review.create_invite(uuid,text,text,bytea),advertiser_admin_write_review.accept_invite(bytea),advertiser_admin_write_review.list_members(uuid),advertiser_admin_write_review.set_member(uuid,uuid,text,text,boolean,boolean,boolean,boolean) TO admin_write_tester;
