import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
import {createAutobidCoreAssembly} from '../../keyword-api/src/autobid-execution-core-integration.mjs';
import {createNaverProductBidAdapter} from '../../keyword-api/src/autobid-naver-product-adapter.mjs';
const socket=process.env.AUTOBID_EXEC_CORE_SOCKET;if(!socket?.includes('/autobid-exec-core.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56568','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:10000})).stdout.trim();
const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
async function fixture({timeout=false,stopDuringWrite=false,changeRuleDuringWrite=false}={}){
 const user=randomUUID(),sid=randomUUID(),conn=randomUUID(),scope=randomUUID(),slotId=randomUUID(),suffix=randomUUID();let price=600,writes=0,stopResult;
 const product=`nad-${suffix}`,group=`grp-${suffix}`,campaign=`cmp-${suffix}`,account=String(Math.floor(Math.random()*899999999)+100000000);
 await sql(`insert into auth.users(id,aud) values('${user}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${user}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${user}','read_connected',1,'${account}');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) select '${scope}','${user}','${conn}',1,'${account}','${campaign}','${group}','${product}',50,1000,10,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',1,'mobileRank',2,'maxBid',900) order by d),true from generate_series(0,6) d;insert into kits_live_consent_candidate.core_state(scope_id,rule_revision,confirmed_bid,running,single_writer_agreement) values('${scope}',0,600,true,true);update kits_live_consent_candidate.core_gate set enabled=true;update kits_live_consent_candidate.control set enabled=true;select public.kits_autobid_live_consent_change_candidate('${user}','${sid}','${scope}','accept',gen_random_uuid(),public.kits_autobid_live_consent_view_candidate('${user}','${sid}','${scope}')->'terms','${pv}','${ph}')`);
 const store={
  async claim(x){return JSON.parse(await sql(`select coalesce(public.kits_exec_claim_review('${x.ruleId}','${x.slotId}',${x.ruleVersion},'${randomUUID()}',${x.expectedSlotMs})::text,'null')`))},
  async markSending(x){return await sql(`select public.kits_exec_mark_review('${x.ruleId}','${x.slotId}',${x.ruleVersion},'${x.attemptId}',${x.beforeBid},${x.proposedBid})`)==='t'},
  async finish(x){return JSON.parse(await sql(`select coalesce(public.kits_exec_finish_review('${x.ruleId}','${x.slotId}',${x.ruleVersion},'${x.attemptId}','${x.status}','${x.reason}')::text,'null')`))},
  async stop(x){if(x.actorId!==user)return null;return JSON.parse(await sql(`select coalesce(public.kits_exec_stop_review('${x.ruleId}','${user}','${sid}',ARRAY[]::uuid[],'${x.operationId}')::text,'null')`))},
 };
 const snapshot=async()=>({customerId:account,campaignId:campaign,groupId:group,productId:product,groupCampaignId:campaign,productGroupId:group,productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:price,observedAt:Date.now()});
 const quote=(device,position,bid)=>({ok:true,kind:'product',targetId:product,device,deviceEchoed:true,execution:'disabled',position,bid,fetchedAt:Date.now()});
 let core;const deps={enabled:true,store,read:snapshot,estimate:async()=>({pc:quote('PC',1,800),mobile:quote('MOBILE',2,700)}),verifyAuthority:async()=>true,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,
  adapterFor:async()=>createNaverProductBidAdapter({enabled:true,apiKey:'synthetic',secretKey:'synthetic',customerId:account,verifyIntent:async x=>await sql(`select public.kits_exec_consume_review('${scope}','${x.intentId}','${x.customerId}','${x.groupId}','${x.targetId}',${x.expectedBid},${x.desiredBid})`)==='t',fetcher:async(_url,opts)=>{
   if(opts.method==='PUT'){writes++;if(stopDuringWrite)stopResult=await core.stop({ruleId:scope,actorId:user,operationId:randomUUID()});if(changeRuleDuringWrite)await sql(`update kits_live_consent_candidate.rule set product='nad-new-${suffix}',revision=revision+1 where id='${scope}'`);if(timeout)throw Error('timeout');price=JSON.parse(opts.body).adAttr.bidAmt}
   return new Response(JSON.stringify({customerId:account,nccAdId:product,nccAdgroupId:group,type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:price,useGroupBidAmt:false}}),{status:200,headers:{'content-type':'application/json'}});
  }})};
 core=createAutobidCoreAssembly(deps);const expectedSlotMs=Number(await sql("select (floor(extract(epoch from clock_timestamp())/600)*600000)::bigint"));return {core,scope,user,slotId,expectedSlotMs,get writes(){return writes},get stopResult(){return stopResult}};
}
test('JS calculation and adapter use DB claim, durable intent, consume and result once',async()=>{
 const f=await fixture();const input={ruleId:f.scope,slotId:f.slotId,ruleVersion:0,expectedSlotMs:f.expectedSlotMs};const outcomes=await Promise.all(Array.from({length:4},()=>f.core.execute(input)));
 assert.equal(outcomes.filter(x=>x.status==='applied').length,1);assert.equal(f.writes,1);assert.equal(await sql(`select state from kits_exec_review.attempt where scope_id='${f.scope}'`),'applied');
});
test('lost PUT result pauses durable rule and blocks later claims',async()=>{
 const f=await fixture({timeout:true}),input={ruleId:f.scope,slotId:f.slotId,ruleVersion:0,expectedSlotMs:f.expectedSlotMs};const result=await f.core.execute(input);assert.equal(result.status,'unconfirmed');assert.equal(f.writes,1);
 assert.equal(await sql(`select state from kits_exec_review.attempt where scope_id='${f.scope}'`),'unconfirmed');assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${f.scope}'`),'f');
 assert.equal((await f.core.execute({...input,slotId:randomUUID()})).status,'skipped');assert.equal(f.writes,1);
});
test('stop after consume reports in-flight while accepted PUT can still complete',async()=>{
 const f=await fixture({stopDuringWrite:true});const result=await f.core.execute({ruleId:f.scope,slotId:f.slotId,ruleVersion:0,expectedSlotMs:f.expectedSlotMs});
 assert.equal(f.stopResult.status,'stopped');assert.equal(f.stopResult.inFlight,true);assert.equal(result.status,'applied');assert.equal(result.controlState,'stopped');assert.equal(f.writes,1);
});
test('late success for an old target is retained as uncertain and cannot overwrite the new rule bid',async()=>{
 const f=await fixture({changeRuleDuringWrite:true});const result=await f.core.execute({ruleId:f.scope,slotId:f.slotId,ruleVersion:0,expectedSlotMs:f.expectedSlotMs});
 assert.equal(result.status,'unconfirmed');assert.equal(result.reason,'target_or_rule_changed_after_send');assert.equal(result.controlState,'stopped');assert.equal(f.writes,1);
 assert.equal(await sql(`select state from kits_exec_review.attempt where scope_id='${f.scope}'`),'unconfirmed');
 assert.equal(await sql(`select confirmed_bid is null and not single_writer_agreement and not running from kits_live_consent_candidate.core_state where scope_id='${f.scope}'`),'t');
});
