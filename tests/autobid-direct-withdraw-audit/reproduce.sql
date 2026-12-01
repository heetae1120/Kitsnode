-- Disposable synthetic fixture; no real account, connection or bidding.
DO $$
DECLARE v_owner uuid:='22222222-2222-4222-8222-222222222222'; v_operator uuid:='11111111-1111-4111-8111-111111111111'; v_scope uuid:='55555555-5555-4555-8555-555555555555'; got text; failed boolean:=false;
BEGIN
 DELETE FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=v_owner;
 INSERT INTO kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows)
 SELECT gen_random_uuid(),id,'user_requested_mock_trial',revision,max_bid,windows,revision,max_bid,windows FROM kits_autobid_schedule_private.scope WHERE id=v_scope;
 IF candidate_mock.review_withdraw(v_owner,ARRAY[v_operator])<>'retention_review_required' THEN RAISE EXCEPTION 'review_preflight_did_not_block'; END IF;
 BEGIN
  PERFORM public.kits_customer_withdraw_direct(v_owner,ARRAY[v_operator]);
 EXCEPTION WHEN foreign_key_violation THEN failed:=true;
 END;
 IF NOT failed THEN RAISE EXCEPTION 'expected_restrict_fk'; END IF;
 IF NOT EXISTS(SELECT FROM auth.users WHERE id=v_owner) OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.scope WHERE id=v_scope) OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=v_scope) OR EXISTS(SELECT FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=v_owner) THEN RAISE EXCEPTION 'withdrawal_rollback_not_atomic'; END IF;
 -- The second case only confirms the isolated cause, not an operational remedy.
 DELETE FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=v_scope;
 got:=public.kits_customer_withdraw_direct(v_owner,ARRAY[v_operator]);
 IF got<>'complete' OR EXISTS(SELECT FROM auth.users WHERE id=v_owner) OR EXISTS(SELECT FROM kits_autobid_schedule_private.scope WHERE owner_id=v_owner) OR EXISTS(SELECT FROM kits_autobid_schedule_private.mock_claim WHERE scope_id=v_scope) THEN RAISE EXCEPTION 'formal_cleanup_not_completed: %',got; END IF;
END $$;
