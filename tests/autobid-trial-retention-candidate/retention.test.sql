-- Synthetic accounts only. Assertions run in throwaway local PostgreSQL.
DO $$
DECLARE a uuid:='a0000000-0000-4000-8000-000000000001';b uuid:='b0000000-0000-4000-8000-000000000002';op uuid:='11111111-1111-4111-8111-111111111111'; ca uuid:='c0000000-0000-4000-8000-000000000001'; cb uuid:='c0000000-0000-4000-8000-000000000002';sa uuid:='d0000000-0000-4000-8000-000000000001';sb uuid:='d0000000-0000-4000-8000-000000000002'; w jsonb:='[{"day":0,"startMinute":540,"endMinute":600,"pcRank":1,"mobileRank":2,"maxBid":900}]'; old_created timestamptz:='2026-01-01 01:00:00+00';old_restored timestamptz:='2026-01-02 01:00:00+00'; got text; failed boolean:=false;
BEGIN
 INSERT INTO auth.users(id,aud) VALUES(a,'authenticated'),(b,'authenticated');
 INSERT INTO kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) VALUES(ca,a,'read_connected',1,'123'),(cb,b,'read_connected',1,'456');
 INSERT INTO kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) VALUES(sa,a,ca,'123',1,'cmp-a','grp-a','nad-a',1000,true,1,w),(sb,b,cb,'456',1,'cmp-b','grp-b','nad-b',1000,true,1,w);
 INSERT INTO kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows,created_at,restored_at,restored_revision) VALUES(gen_random_uuid(),sa,'user_requested_mock_trial',0,800,w,1,1000,w,old_created,old_restored,2),(gen_random_uuid(),sb,'user_requested_mock_trial',0,700,w,1,1000,w,old_created,NULL,NULL);
 CREATE TABLE candidate_mock.repro_connection_fk(connection_id uuid REFERENCES kitsnode_ads_private.connections(id));
 INSERT INTO candidate_mock.repro_connection_fk VALUES(ca);
 BEGIN PERFORM public.kits_customer_withdraw_direct(a,ARRAY[op]); EXCEPTION WHEN foreign_key_violation THEN failed:=true; END;
 IF NOT failed OR (SELECT count(*) FROM autobid_trial_retention_review.retained_snapshot)<>0 OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=sa) OR NOT EXISTS(SELECT FROM auth.users WHERE id=a) THEN RAISE EXCEPTION 'rollback_not_atomic'; END IF;
 DELETE FROM candidate_mock.repro_connection_fk WHERE connection_id=ca;
 got:=public.kits_customer_withdraw_direct(a,ARRAY[op]);
 IF got<>'complete' OR EXISTS(SELECT FROM auth.users WHERE id=a) OR EXISTS(SELECT FROM kits_autobid_schedule_private.scope WHERE id=sa) OR EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=sa) THEN RAISE EXCEPTION 'cleanup_failed %',got; END IF;
 IF NOT EXISTS(SELECT FROM autobid_trial_retention_review.retained_snapshot WHERE before_max_bid=800 AND after_max_bid=1000 AND before_windows=w AND after_windows=w AND created_at=old_created AND restored_at=old_restored) THEN RAISE EXCEPTION 'required_values_missing'; END IF;
 IF EXISTS(SELECT FROM autobid_trial_retention_review.retained_snapshot WHERE id IN (a,ca,sa) OR batch IN (a,ca,sa)) THEN RAISE EXCEPTION 'original_identifiers_retained'; END IF;
 IF (SELECT count(*) FROM autobid_trial_retention_review.retained_snapshot)<>1 OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=sb) OR NOT EXISTS(SELECT FROM auth.users WHERE id=b) THEN RAISE EXCEPTION 'other_owner_affected'; END IF;
 IF has_table_privilege('anon','autobid_trial_retention_review.retained_snapshot','select') OR has_table_privilege('authenticated','autobid_trial_retention_review.retained_snapshot','select') OR has_table_privilege('service_role','autobid_trial_retention_review.retained_snapshot','select') THEN RAISE EXCEPTION 'bad_privileges'; END IF;
END $$;
DO $$
DECLARE a uuid:='f0000000-0000-4000-8000-000000000001'; c uuid:='f0000000-0000-4000-8000-000000000002';s uuid:='f0000000-0000-4000-8000-000000000003';op uuid:='11111111-1111-4111-8111-111111111111';w jsonb:='[{"day":0,"startMinute":0,"endMinute":60,"pcRank":1,"mobileRank":1,"maxBid":900,"unexpected":"private"}]';failed boolean:=false;
BEGIN
 INSERT INTO auth.users(id,aud) VALUES(a,'authenticated');
 INSERT INTO kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) VALUES(c,a,'read_connected',1,'999');
 INSERT INTO kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) VALUES(s,a,c,'999',1,'cmp-x','grp-x','nad-x',1000,true,1,'[]');
 INSERT INTO kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows) VALUES(gen_random_uuid(),s,'user_requested_mock_trial',0,800,w,1,1000,'[]');
 BEGIN PERFORM public.kits_customer_withdraw_direct(a,ARRAY[op]);EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'cleanup_unavailable' THEN RAISE; END IF;failed:=true;END;
 IF NOT failed OR NOT EXISTS(SELECT FROM auth.users WHERE id=a) OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=s) OR EXISTS(SELECT FROM autobid_trial_retention_review.retained_snapshot WHERE before_windows::text LIKE '%private%') THEN RAISE EXCEPTION 'unsafe_snapshot_not_rejected';END IF;
 IF (SELECT array_agg(column_name::text ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='autobid_trial_retention_review' AND table_name='retained_snapshot')<>ARRAY['id','batch','before_max_bid','before_windows','after_max_bid','after_windows','created_at','restored_at'] THEN RAISE EXCEPTION 'unexpected_retention_columns';END IF;
 IF EXISTS(SELECT FROM autobid_trial_retention_review.retained_snapshot WHERE id IN (a,c,s) OR batch IN (a,c,s)) THEN RAISE EXCEPTION 'identifying_id_reused';END IF;
END $$;
DO $$
DECLARE a uuid:='a1000000-0000-4000-8000-000000000001'; other_conn uuid:='c0000000-0000-4000-8000-000000000002';s uuid:='a1000000-0000-4000-8000-000000000003';op uuid:='11111111-1111-4111-8111-111111111111'; n bigint; failed boolean:=false;
BEGIN
 INSERT INTO auth.users(id,aud) VALUES(a,'authenticated');
 INSERT INTO kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) VALUES(s,a,other_conn,'456',1,'cmp-x','grp-x','nad-shared',1000,true,1,'[]');
 INSERT INTO kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows) VALUES(gen_random_uuid(),s,'user_requested_mock_trial',0,830,'[]',1,1000,'[]');
 SELECT count(*) INTO n FROM autobid_trial_retention_review.retained_snapshot;
 BEGIN PERFORM public.kits_customer_withdraw_direct(a,ARRAY[op]);EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'cleanup_unavailable' THEN RAISE; END IF;failed:=true;END;
 IF NOT failed OR (SELECT count(*) FROM autobid_trial_retention_review.retained_snapshot)<>n OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.scope WHERE id=s) OR NOT EXISTS(SELECT FROM kits_autobid_schedule_private.mock_trial_scope_changes WHERE scope_id=s) THEN RAISE EXCEPTION 'shared_reference_not_blocked';END IF;
END $$;
