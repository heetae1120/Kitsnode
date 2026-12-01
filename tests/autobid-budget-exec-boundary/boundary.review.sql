-- Disposable synthetic transaction study. No provider, scheduler, route, or production grants.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE SCHEMA budget_exec_review;
CREATE TABLE budget_exec_review.binding(scope uuid PRIMARY KEY,target uuid UNIQUE NOT NULL REFERENCES budget_fixture.target(id),connection_id uuid NOT NULL,account_id text NOT NULL,provider_id text NOT NULL,connection_generation uuid NOT NULL,grant_generation uuid NOT NULL,active boolean NOT NULL);
CREATE TABLE budget_exec_review.attempt(id uuid PRIMARY KEY,scope uuid NOT NULL REFERENCES budget_exec_review.binding(scope),slot uuid NOT NULL,target uuid NOT NULL,connection_id uuid NOT NULL,account_id text NOT NULL,provider_id text NOT NULL,connection_generation uuid NOT NULL,grant_generation uuid NOT NULL,rule_version bigint NOT NULL,control_version bigint NOT NULL,state text NOT NULL CHECK(state IN ('sending','consumed','blocked')),reason text,UNIQUE(scope,slot));
CREATE TABLE budget_exec_review.receipt(attempt uuid PRIMARY KEY REFERENCES budget_exec_review.attempt(id),target uuid NOT NULL,kind text NOT NULL CHECK(kind='budget_reached'),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON SCHEMA budget_exec_review FROM PUBLIC,budget_fixture_importer;
REVOKE ALL ON ALL TABLES IN SCHEMA budget_exec_review FROM PUBLIC,budget_fixture_importer;
-- Caller cannot supply an account, target or result. For this study the binding
-- and attempt are pre-created by trusted fixtures. Transaction locks target first,
-- then binding/attempt; every competing writer must take the same target lock.
CREATE FUNCTION budget_exec_review.consume(p_scope uuid,p_attempt uuid,p_slot uuid,p_rule bigint,p_control bigint) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b budget_exec_review.binding%rowtype;a budget_exec_review.attempt%rowtype;t budget_fixture.target%rowtype;v text;
BEGIN
 SELECT * INTO b FROM budget_exec_review.binding WHERE scope=p_scope;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 SELECT * INTO t FROM budget_fixture.target WHERE id=b.target FOR UPDATE;
 IF NOT FOUND THEN RETURN 'denied'; END IF;
 SELECT * INTO b FROM budget_exec_review.binding WHERE scope=p_scope AND target=t.id FOR UPDATE;
 IF NOT FOUND OR NOT b.active OR t.connection_id<>b.connection_id OR t.account_id<>b.account_id OR t.provider_id<>b.provider_id THEN RETURN 'denied'; END IF;
 IF NOT EXISTS(SELECT FROM budget_fixture.delegation d JOIN budget_fixture.target_generation g ON g.target=t.id WHERE d.connection_id=b.connection_id AND d.active AND d.account_id=b.account_id AND d.generation=b.connection_generation AND d.grant_generation=b.grant_generation AND g.generation=b.connection_generation AND g.grant_generation=b.grant_generation) THEN RETURN 'denied'; END IF;
 SELECT * INTO a FROM budget_exec_review.attempt WHERE id=p_attempt AND scope=p_scope AND slot=p_slot AND rule_version=p_rule AND control_version=p_control FOR UPDATE;
 IF NOT FOUND OR a.state<>'sending' OR a.target<>t.id OR a.connection_id<>b.connection_id OR a.account_id<>b.account_id OR a.provider_id<>b.provider_id OR a.connection_generation<>b.connection_generation OR a.grant_generation<>b.grant_generation THEN RETURN 'denied'; END IF;
 v:=budget_fixture.assess(t.id);
 IF v='budget_reached' THEN
  UPDATE budget_exec_review.attempt SET state='blocked',reason='budget_reached_before_write' WHERE id=a.id;
  INSERT INTO budget_exec_review.receipt(attempt,target,kind) VALUES(a.id,t.id,'budget_reached');
  RETURN 'budget_blocked';
 END IF;
 IF v<>'allow' THEN RETURN 'denied'; END IF;
 UPDATE budget_exec_review.attempt SET state='consumed' WHERE id=a.id;
 RETURN 'consumed';
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA budget_exec_review FROM PUBLIC,budget_fixture_importer;
