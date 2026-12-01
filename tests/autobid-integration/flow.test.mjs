import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createFormalTimetableAdapter} from '../../autobid-origin-snapshot/keyword-api/src/autobid-formal-timetable-adapter.mjs';
import {createFormalMockRpcReview} from '../../autobid-origin-snapshot/keyword-api/src/autobid-formal-mock-rpc-review.mjs';
import {createTimedProviderRead} from '../../autobid-origin-snapshot/keyword-api/src/shopping-timed-provider-read-candidate.mjs';
import {createTimedMockRunner} from '../../autobid-origin-snapshot/keyword-api/src/shopping-timed-mock-runner-candidate.mjs';
const socket=process.env.AUTOBID_INTEGRATION_SOCKET;
if(!socket?.includes('/autobid-integration.'))throw Error('isolated database required');
const exec=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56558','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await exec('psql',[...args,q],{timeout:10000})).stdout.trim();
const quote=x=>x===null||x===undefined?'NULL':`'${String(typeof x==='object'?JSON.stringify(x):x).replaceAll("'","''")}'`;
const actor='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',scope='55555555-5555-4555-8555-555555555555';
const rpcArgs={kits_formal_mock_claim:['p_claim','p_scope','p_revision'],kits_formal_mock_load:['p_claim','p_scope','p_revision','p_tick'],kits_formal_mock_append:['p_claim','p_scope','p_revision','p_tick','p_result'],kits_autobid_mock_timetable:['p_actor','p_session','p_operators','p_scope','p_action','p_operation','p_revision','p_windows']};
const serviceClient={async rpc(name,input){if(!rpcArgs[name])throw Error('unexpected RPC');const params=rpcArgs[name].map(k=>k==='p_operators'?`array[${input[k].map(quote).join(',')}]::uuid[]`:quote(input[k])).join(',');return {data:JSON.parse(await sql(`select coalesce(to_jsonb(public.${name}(${params})),'null'::jsonb)::text`))}}};
const control=enabled=>`select public.kits_formal_mock_control('${actor}','${sid}',array['${actor}'::uuid],${enabled},gen_random_uuid())`;
const consent=allowed=>`select kits_autobid_schedule_private.test_set_consent('${owner}','${scope}',${allowed})`;
const windows=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:1000}));
const fixture=async()=>{
 await sql(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}';truncate kits_autobid_schedule_private.mock_claim;insert into kits_autobid_schedule_private.assignment values('${actor}','${scope}',true) on conflict do nothing;insert into kits_autobid_schedule_private.test_consent values('${scope}',true) on conflict(scope_id) do update set allowed=true;${control(true)}`);
 const adapter=createFormalTimetableAdapter({enabled:true,ruleId:scope,verifySession:async()=>({id:actor,sessionId:sid}),readOperators:()=>actor,serviceClient});
 const before=await adapter.read({token:'fixture',ruleId:scope});assert.equal(before.ok,true);
 const save=await adapter.save({token:'fixture',ruleId:scope,operationId:crypto.randomUUID(),windows,expectedVersion:before.revision,expectedControlVersion:before.controlVersion});assert.equal(save.ok,true);
 const after=await adapter.read({token:'fixture',ruleId:scope});assert.equal(after.revision,before.revision+1);assert.deepEqual(after.strategy.windows,windows);
 return after.revision;
};
const build=(onRead=async()=>{})=>{
 const rpc=createFormalMockRpcReview({enabled:true,serviceClient});let reads=0;
 const provider=createTimedProviderRead({loadClaim:rpc.loadClaim,catalogForScope:()=>async({action})=>{if(++reads===1)await onRead();return {ok:true,items:action==='campaigns'?[{id:'cmp-test'}]:action==='groups'?[{id:'grp-test',status:'ELIGIBLE',bid:100,userLock:false}]:[{id:'nad-test',status:'ELIGIBLE',bid:600,useGroupBid:false,userLock:false}]}},estimateForScope:()=>async({device,position})=>({ok:true,kind:'product',targetId:'nad-test',device,deviceEchoed:true,execution:'disabled',position,bid:800,fetchedAt:Date.now()})});
 return createTimedMockRunner({enabled:true,store:rpc.store,provider});
};
test('saved timetable drives DB claim, mock calculation and result',async()=>{
 const revision=await fixture();const result=await build()({ruleId:scope,ruleVersion:revision});assert.equal(result.status,'recorded');
 const row=JSON.parse(await sql(`select result::text from kits_autobid_schedule_private.mock_claim where scope_id='${scope}'`));assert.equal(row.currentBid,600);assert.equal(row.proposedBid,610);assert.equal(row.execution,'disabled');
});
test('consent withdrawal during provider read prevents result and reconsent cannot revive old claim',async()=>{
 const revision=await fixture();let changed=false;const result=await build(async()=>{if(!changed){changed=true;assert.equal(await sql(consent(false)),'t')}})({ruleId:scope,ruleVersion:revision});
 assert.notEqual(result.status,'recorded');assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_claim where scope_id='${scope}' and state='recorded'`),'0');
 const row=JSON.parse(await sql(`select json_build_object('id',id,'tick',tick_ms)::text from kits_autobid_schedule_private.mock_claim where scope_id='${scope}'`));
 assert.equal(await sql(consent(true)),'t');assert.equal(await sql(`select public.kits_formal_mock_append('${row.id}','${scope}',${revision},${row.tick},'{"status":"shadow_only","execution":"disabled","currentBid":600,"proposedBid":610,"blockers":[]}'::jsonb)`),'f');
});
test('global stop during provider read prevents the pending result',async()=>{
 const revision=await fixture();let changed=false;const result=await build(async()=>{if(!changed){changed=true;assert.equal(await sql(control(false)),'t')}})({ruleId:scope,ruleVersion:revision});
 assert.notEqual(result.status,'recorded');assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_claim where scope_id='${scope}' and state='recorded'`),'0');
});
test('withdrawal and stop serialize with a worker holding its DB locks',async()=>{
 for(const kind of ['consent','stop']){
  const revision=await fixture();
  const claim=JSON.parse(await sql(`select public.kits_formal_mock_claim(gen_random_uuid(),'${scope}',${revision})::text`));assert.ok(claim?.claimId);
  const app=`autobid_hold_${kind}`;
  const hold=sql(`set application_name='${app}';begin;select kits_autobid_schedule_private.mock_window('${scope}',${revision},${claim.tickMs}) is not null;select pg_sleep(0.7);commit`);
  let ready=false;
  for(let i=0;i<80;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event='PgSleep'`)==='1'){ready=true;break}await new Promise(resolve=>setTimeout(resolve,20))}
  assert.equal(ready,true,'worker did not acquire locks');
  const start=Date.now();assert.equal(await sql(kind==='consent'?consent(false):control(false)),'t');assert.ok(Date.now()-start>=250,'control did not wait for worker transaction');await hold;
  const result=JSON.stringify({status:'shadow_only',execution:'disabled',currentBid:600,proposedBid:610,blockers:[]});
  assert.equal(await sql(`select public.kits_formal_mock_append('${claim.claimId}','${scope}',${revision},${claim.tickMs},${quote(result)}::jsonb)`),'f');
 }
});
