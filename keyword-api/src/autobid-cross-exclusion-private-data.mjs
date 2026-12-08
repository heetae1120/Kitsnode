// Static private RPC commands. No SQL text is sent to or executed by the
// privileged function. Unknown table operations fail closed.
const commands=[
 ['applied_plan_latest',"SELECT p.*,i.operation_id AS applied_operation_id,(SELECT coalesce(jsonb_object_agg(s.group_id,s.n),'{}'::jsonb) FROM (SELECT group_id,count(*)::int AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=i.operation_id AND state='applied' GROUP BY group_id) s) AS applied_counts FROM kitsnode_autobid_admin.cross_exclusion_plans p JOIN kitsnode_autobid_admin.cross_exclusion_intents i ON i.plan_id=p.id WHERE p.connection_id=$1 AND p.campaign_id=$2 AND p.state='applied' AND i.state='applied' AND EXISTS(SELECT FROM jsonb_array_elements(p.plan->'groups') g WHERE g->>'groupId'=$3) ORDER BY p.version DESC,p.created_at DESC LIMIT 1 FOR UPDATE OF p,i"],
 ['ownership_read','SELECT * FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=$1 AND delegation_generation=$2 AND campaign_id=$3 AND group_id=$4 FOR UPDATE'],
 ['plan_read','SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE id=$1 AND connection_id=$2 AND campaign_id=$3 FOR UPDATE'],
 ['phases_read',"SELECT phase FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND group_id=$2 AND state='applied' ORDER BY step_index"],
 ['prepare_read','SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE prepare_operation_id=$1 FOR UPDATE'],
 ['ownership_insert',"INSERT INTO kitsnode_autobid_admin.cross_exclusion_ownership(connection_id,delegation_generation,campaign_id,group_id,target_id,revision,managed_rows) VALUES($1,$2,$3,$4,$5,0,'[]')"],
 ['version_next','SELECT coalesce(max(version),0)+1 AS next FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE connection_id=$1 AND campaign_id=$2'],
 ['plan_insert',"INSERT INTO kitsnode_autobid_admin.cross_exclusion_plans(id,version,actor_id,session_id,connection_id,campaign_id,prepare_operation_id,request_hash,plan_hash,plan,snapshots,bindings,review,cohort_proof,state,expires_at_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,'prepared',$15) RETURNING *"],
 ['plan_confirm',"UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state='confirmed',confirm_operation_id=$2,confirmed_at=clock_timestamp() WHERE id=$1"],
 ['intent_read','SELECT * FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1 FOR UPDATE'],
 ['operation_read','SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1'],
 ['unresolved_read',"SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=$1 AND campaign_id=$2 AND state IN('reserved','sending','unknown')"],
 ['intent_insert',"INSERT INTO kitsnode_autobid_admin.cross_exclusion_intents(operation_id,actor_id,session_id,connection_id,campaign_id,plan_id,plan_version,plan_hash,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'reserved')"],
 ['step_insert',"INSERT INTO kitsnode_autobid_admin.cross_exclusion_steps(operation_id,step_id,step_index,group_id,target_id,phase,expected_rows_hash,desired_rows_hash,desired_rows,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'reserved')"],
 ['step_read','SELECT * FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND step_id=$2 FOR UPDATE'],
 ['previous_read',"SELECT step_id FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND step_index<$2 AND state<>'applied'"],
 ['step_consume',"UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='sending',body_hash=$3,body=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2"],
 ['intent_consume',"UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state='sending',updated_at=clock_timestamp() WHERE operation_id=$1"],
 ['step_unknown',"UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='unknown',updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2"],
 ['applied_count',"SELECT count(*)::int AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND group_id=$2 AND state='applied'"],
 ['ownership_update','UPDATE kitsnode_autobid_admin.cross_exclusion_ownership SET managed_rows=$5::jsonb,revision=revision+1,last_plan_id=$6,last_operation_id=$7,updated_at=clock_timestamp() WHERE connection_id=$1 AND delegation_generation=$2 AND campaign_id=$3 AND group_id=$4'],
 ['step_applied',"UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='applied',observed_fingerprint=$3,observed_rows=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2"],
 ['states_read','SELECT state FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1'],
 ['intent_finish','UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state=$2,updated_at=clock_timestamp() WHERE operation_id=$1'],
 ['plan_finish','UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state=$2 WHERE id=$1']
];
const commandBySql=new Map(commands.map(([key,sql])=>[sql,key]));
export function crossExclusionPrivateClient(db,scope,mode){
 return Object.freeze({async query(sql,values=[]){
  const action=commandBySql.get(sql);
  if(!action){if(/kitsnode_autobid_admin\.cross_exclusion_(?:plans|ownership|intents|steps)\b/.test(sql))throw Error('unsupported_private_operation');return db.query(sql,values);}
  const result=(await db.query('SELECT kitsnode_autobid_admin.cross_exclusion_data($1,$2,$3,$4,$5,$6,$7::jsonb) AS value',[scope.actor.id,scope.actor.sessionId,scope.actor.expiresAtMs,scope.connectionId,mode,action,JSON.stringify(values)])).rows[0]?.value;
  if(!result||!Array.isArray(result.rows))throw Error('private_operation_unavailable');return result;
 }});
}
