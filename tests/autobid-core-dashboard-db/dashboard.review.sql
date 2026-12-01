-- Disposable candidate only. Caller must authenticate actor/session and supply a trusted server-side operator registry.
DO $$ BEGIN IF current_setting('kits.autobid_isolated_fixture',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'isolated_test_only'; END IF; END $$;
CREATE FUNCTION public.kits_autobid_core_dashboard_review(p_actor uuid,p_session uuid,p_operators uuid[],p_scope uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r kits_live_consent_candidate.rule%rowtype; s kits_live_consent_candidate.core_state%rowtype; a kits_exec_review.attempt%rowtype; flight boolean; outcome text; explanation text;
BEGIN
 IF NOT kits_live_consent_candidate.core_actor_scope(p_actor,p_session,p_operators,p_scope,false) THEN RETURN NULL; END IF;
 SELECT * INTO r FROM kits_live_consent_candidate.rule WHERE id=p_scope;
 SELECT * INTO s FROM kits_live_consent_candidate.core_state WHERE scope_id=p_scope FOR UPDATE;
 SELECT * INTO a FROM kits_exec_review.attempt WHERE scope_id=p_scope ORDER BY created_at DESC,id DESC LIMIT 1;
 SELECT EXISTS(SELECT 1 FROM kits_exec_review.attempt WHERE scope_id=p_scope AND state IN ('claimed','sending','consumed','unconfirmed')) INTO flight;
 outcome:=CASE WHEN a.state='applied' THEN 'applied' WHEN a.state='blocked' THEN 'blocked' WHEN a.state='unchanged' THEN 'calculated' ELSE 'uncertain' END;
 explanation:=CASE a.state WHEN 'applied' THEN '모의 확인된 입찰가 변경' WHEN 'blocked' THEN '입찰가 변경 차단' WHEN 'unchanged' THEN '목표 범위 유지' WHEN 'paused' THEN '외부 변경 확인 필요' WHEN 'unconfirmed' THEN '변경 결과 확인 필요' ELSE '처리 진행 중' END;
 RETURN jsonb_build_object('ok',true,'mode','review','execution','disabled',
 'product',jsonb_build_object('id',r.id,'account',r.account,'campaign',r.campaign,'group',r.ad_group,'product',r.product),
 'rule',jsonb_build_object('revision',r.revision,'minBid',r.min_bid,'maxBid',r.max_bid,'maxChange',r.max_change,'windows',r.windows),
 'controlVersion',coalesce(s.control_version,0),'running',coalesce(s.running,false),'inFlight',flight,
 'status',CASE WHEN coalesce(s.running,false) THEN 'running' WHEN flight OR a.state IN ('paused','unconfirmed') THEN 'attention' ELSE 'stopped' END,'canStart',false,
 'result',CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('at',floor(extract(epoch FROM coalesce(a.finished_at,a.created_at))*1000)::bigint,'currentBid',a.before_bid,'proposedBid',a.proposed_bid,'outcome',outcome,'reason',explanation,'afterStop',a.after_stop,'attemptRuleRevision',a.rule_revision,'attemptControlVersion',a.control_version,'attemptProduct',a.product,'matchesCurrentRule',(a.rule_revision=r.revision AND a.account=r.account AND a.campaign_id=r.campaign AND a.group_id=r.ad_group AND a.product=r.product)) END);
END $$;
REVOKE ALL ON FUNCTION public.kits_autobid_core_dashboard_review(uuid,uuid,uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
