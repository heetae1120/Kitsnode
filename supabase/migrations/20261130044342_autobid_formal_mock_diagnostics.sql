-- Service-only mock diagnostic; never authorizes a claim or a bid.
BEGIN;
CREATE FUNCTION public.kits_formal_mock_discovery_diagnostic(p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ctl kits_autobid_schedule_private.mock_control%rowtype; s kits_autobid_schedule_private.scope%rowtype; c kitsnode_ads_private.connections%rowtype; owner uuid; n bigint; local_time timestamp; weekday integer; minute integer; window_count integer;
BEGIN
 IF p_scope IS NULL THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO ctl FROM kits_autobid_schedule_private.mock_control WHERE id FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF NOT ctl.enabled THEN RETURN jsonb_build_object('state','stopped'); END IF;
 SELECT owner_id INTO owner FROM kits_autobid_schedule_private.scope WHERE id=p_scope;
 IF owner IS NULL OR NOT pg_try_advisory_xact_lock(hashtextextended(owner::text,0)) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM kitsnode_member_private.deletion_access_blocks WHERE subject_id=owner) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 PERFORM 1 FROM auth.users WHERE id=owner AND deleted_at IS NULL AND aud='authenticated' AND NOT coalesce(is_anonymous,false) AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO c FROM kitsnode_ads_private.connections WHERE id=(SELECT connection_id FROM kits_autobid_schedule_private.scope WHERE id=p_scope) AND user_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','blocked'); END IF;
 SELECT * INTO s FROM kits_autobid_schedule_private.scope WHERE id=p_scope AND owner_id=owner FOR UPDATE NOWAIT;
 IF NOT FOUND OR NOT s.active OR s.max_bid>1000 OR s.max_bid<50 OR c.id<>s.connection_id OR c.user_id<>s.owner_id OR c.status<>'read_connected' OR c.customer_id IS DISTINCT FROM s.customer_id OR c.revision IS DISTINCT FROM s.connection_revision OR jsonb_typeof(s.windows) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF jsonb_array_length(s.windows)>42 OR EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']<>'{}'::jsonb OR NOT(x ?& ARRAY['day','startMinute','endMinute','pcRank','mobileRank','maxBid']) OR EXISTS(SELECT 1 FROM jsonb_each(x) e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR (e.value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})$')) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int NOT BETWEEN 0 AND 6 OR (x->>'startMinute')::int NOT BETWEEN 0 AND 1439 OR (x->>'endMinute')::int NOT BETWEEN 1 AND 1440 OR (x->>'startMinute')::int >= (x->>'endMinute')::int OR (x->>'pcRank')::int NOT BETWEEN 1 AND 3 OR (x->>'mobileRank')::int NOT BETWEEN 1 AND 4 OR (x->>'maxBid')::int NOT BETWEEN 50 AND least(s.max_bid,1000) OR (x->>'maxBid')::int % 10<>0) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.windows) WITH ORDINALITY x(a,i) CROSS JOIN jsonb_array_elements(s.windows) WITH ORDINALITY y(b,j) WHERE x.i<y.j AND x.a->>'day'=y.b->>'day' AND (x.a->>'startMinute')::int<(y.b->>'endMinute')::int AND (y.b->>'startMinute')::int<(x.a->>'endMinute')::int) THEN RETURN jsonb_build_object('state','blocked'); END IF;
 n:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;local_time:=to_timestamp(n/1000.0) AT TIME ZONE 'Asia/Seoul';weekday:=extract(isodow FROM local_time)::integer-1;minute:=extract(hour FROM local_time)::integer*60+extract(minute FROM local_time)::integer;
 SELECT count(*) INTO window_count FROM jsonb_array_elements(s.windows) x WHERE (x->>'day')::int=weekday AND (x->>'startMinute')::int<=minute AND minute<(x->>'endMinute')::int;
 IF window_count=0 THEN RETURN jsonb_build_object('state','outside_window'); END IF;
 IF window_count<>1 OR kits_autobid_schedule_private.mock_window(p_scope,s.revision,floor(n/60000.0)::bigint*60000) IS NULL THEN RETURN jsonb_build_object('state','blocked'); END IF;
 RETURN jsonb_build_object('state','ready','revision',s.revision);
EXCEPTION WHEN lock_not_available OR invalid_text_representation OR numeric_value_out_of_range OR data_exception THEN RETURN jsonb_build_object('state','blocked');
END $$;
REVOKE ALL ON FUNCTION public.kits_formal_mock_discovery_diagnostic(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.kits_formal_mock_discovery_diagnostic(uuid) TO service_role;
COMMIT;
