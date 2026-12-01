-- Preserve non-identifying timetable audit on the existing Auth deletion path.
-- No new deletion endpoint, scheduler or bid writer is created.
BEGIN;
CREATE TABLE kits_autobid_schedule_private.retained_audit (
 id uuid PRIMARY KEY, owner_pseudonym uuid NOT NULL, actor_pseudonym uuid NOT NULL,
 expected_revision bigint NOT NULL, saved_revision bigint NOT NULL,
 windows jsonb NOT NULL, created_at timestamptz NOT NULL
);
ALTER TABLE kits_autobid_schedule_private.retained_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON kits_autobid_schedule_private.retained_audit FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION kits_autobid_schedule_private.before_auth_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE subject uuid:=OLD.id; owner_alias uuid:=gen_random_uuid(); actor_alias uuid:=gen_random_uuid();
BEGIN
 IF TG_OP='UPDATE' AND (OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL) THEN RETURN NEW; END IF;
 -- Different subjects can share an assignment/audit, so member locks alone
 -- do not serialize their simultaneous deletions. Fail fast rather than wait
 -- while an Auth row or application rows are already locked.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('kits-autobid-timetable-retention',0)) THEN RAISE EXCEPTION 'autobid_retention_busy' USING ERRCODE='55P03'; END IF;
 -- The auth row is already locked by DELETE/UPDATE: never wait on the same
 -- member lock held by a timetable request waiting on this auth row.
 IF NOT pg_try_advisory_xact_lock(hashtextextended(subject::text,0)) THEN RAISE EXCEPTION 'autobid_member_busy' USING ERRCODE='55P03'; END IF;
 -- Do not wait behind a scope writer while an auth row is held.
 PERFORM 1 FROM kits_autobid_schedule_private.scope WHERE owner_id=subject ORDER BY id FOR UPDATE NOWAIT;
 INSERT INTO kits_autobid_schedule_private.retained_audit(id,owner_pseudonym,actor_pseudonym,expected_revision,saved_revision,windows,created_at)
 SELECT gen_random_uuid(),owner_alias,gen_random_uuid(),a.expected_revision,a.saved_revision,a.windows,a.created_at
 FROM kits_autobid_schedule_private.audit a JOIN kits_autobid_schedule_private.scope s ON s.id=a.scope_id WHERE s.owner_id=subject;
 DELETE FROM kits_autobid_schedule_private.audit WHERE scope_id IN (SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=subject);
 DELETE FROM kits_autobid_schedule_private.assignment WHERE scope_id IN (SELECT id FROM kits_autobid_schedule_private.scope WHERE owner_id=subject) OR actor_id=subject;
 DELETE FROM kits_autobid_schedule_private.scope WHERE owner_id=subject;
 -- Audits written by this actor for other owners remain but no longer identify
 -- the departing account. IDs are random and have no re-identification map.
 UPDATE kits_autobid_schedule_private.audit SET actor_id=actor_alias WHERE actor_id=subject;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION kits_autobid_schedule_private.before_auth_delete() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER autobid_timetable_auth_delete BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION kits_autobid_schedule_private.before_auth_delete();
CREATE TRIGGER autobid_timetable_auth_soft_delete BEFORE UPDATE OF deleted_at ON auth.users FOR EACH ROW EXECUTE FUNCTION kits_autobid_schedule_private.before_auth_delete();
COMMIT;
