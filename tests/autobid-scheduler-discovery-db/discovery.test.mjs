import test from 'node:test';import assert from 'node:assert/strict';import {execFile,spawn} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
import {createAutobidSchedulerCore} from '../../keyword-api/src/autobid-scheduler-core.mjs';
import {createAutobidCoreAssembly} from '../../keyword-api/src/autobid-execution-core-integration.mjs';
import {createNaverProductBidAdapter} from '../../keyword-api/src/autobid-naver-product-adapter.mjs';
const socket=process.env.AUTOBID_DISCOVERY_SOCKET;if(!socket?.includes('/autobid-discovery-db.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56577','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:10000})).stdout.trim();
const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
async function fixture({timeout=false,stopDuringWrite=false,changeRuleDuringWrite=false,outsideWindow=false}={}){
 const user=randomUUID(),sid=randomUUID(),conn=randomUUID(),scope=randomUUID(),slotId=randomUUID(),suffix=randomUUID();let price=600,writes=0,stopResult;
 const product=`nad-${suffix}`,group=`grp-${suffix}`,campaign=`cmp-${suffix}`,account=String(Math.floor(Math.random()*899999999)+100000000);
 await sql(`insert into auth.users(id,aud) values('${user}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${user}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${user}','read_connected',1,'${account}');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) select '${scope}','${user}','${conn}',1,'${account}','${campaign}','${group}','${product}',50,1000,10,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',1,'mobileRank',2,'maxBid',900) order by d),true from generate_series(0,6) d ${outsideWindow?"where d<>(extract(isodow from clock_timestamp() at time zone 'Asia/Seoul')::int-1)":""};insert into kits_live_consent_candidate.core_state(scope_id,rule_revision,confirmed_bid,running,single_writer_agreement) values('${scope}',0,600,true,true);update kits_live_consent_candidate.core_gate set enabled=true;update kits_live_consent_candidate.control set enabled=true;select public.kits_autobid_live_consent_change_candidate('${user}','${sid}','${scope}','accept',gen_random_uuid(),public.kits_autobid_live_consent_view_candidate('${user}','${sid}','${scope}')->'terms','${pv}','${ph}')`);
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
 core=createAutobidCoreAssembly(deps);const expectedSlotMs=Number(await sql("select (floor(extract(epoch from clock_timestamp())/600)*600000)::bigint"));return {core,scope,user,conn,slotId,expectedSlotMs,get writes(){return writes},get stopResult(){return stopResult}};
}


async function page(slot,cursor=null,limit=100){return JSON.parse(await sql(`begin isolation level repeatable read;select public.kits_exec_discover_review(${slot},${cursor?`'${cursor}'`:'null'},${limit})::text;commit`))}
test('DB discovery applies consent, state, pending fence, bounds and deterministic cursor',async()=>{
 const fixtures=[];for(let i=0;i<5;i++)fixtures.push(await fixture());const outside=await fixture({outsideWindow:true});
 const sorted=fixtures.sort((a,b)=>a.scope.localeCompare(b.scope)),slot=sorted[0].expectedSlotMs;
 await sql(`create table kits_exec_review.discovery_test_time(ms bigint not null);insert into kits_exec_review.discovery_test_time values(${slot+1000});create function kits_exec_review.discovery_test_now() returns timestamptz language sql as $$select to_timestamp(ms/1000.0) from kits_exec_review.discovery_test_time$$`);
 for(const fn of ['kits_exec_review.eligible(uuid,bigint)','public.kits_exec_discover_review(bigint,text,integer)']){let d=await sql(`select pg_get_functiondef('${fn}'::regprocedure)`);await sql(d.replaceAll('clock_timestamp()','kits_exec_review.discovery_test_now()'))}
 await sql(`update kits_live_consent_candidate.core_state set running=false where scope_id='${sorted[1].scope}';update kits_live_consent_candidate.consent set active=false where scope_id='${sorted[2].scope}'`);
 assert.ok(!(await page(slot)).items.some(x=>x.ruleId===outside.scope));
 const a=await page(slot,null,1);assert.deepEqual(a.items.map(x=>x.ruleId),[sorted[0].scope]);assert.ok(a.nextCursor);
 const newcomer=await fixture();await sql(`update kits_live_consent_candidate.core_state set running=false where scope_id='${sorted[3].scope}'`);
 const b=await page(slot,a.nextCursor,1);assert.deepEqual(b.items.map(x=>x.ruleId),[sorted[3].scope]);assert.ok(b.nextCursor);
 const c=await page(slot,b.nextCursor,1);assert.deepEqual(c.items.map(x=>x.ruleId),[sorted[4].scope]);if(c.nextCursor)assert.deepEqual((await page(slot,c.nextCursor,1)).items,[]);
 assert.equal(new Set([...a.items,...b.items,...c.items].map(x=>x.ruleId)).size,3);assert.ok(![...a.items,...b.items,...c.items].some(x=>x.ruleId===newcomer.scope));
 assert.deepEqual((await page(slot,null,1)).items,a.items);
 await sql(`update kits_live_consent_candidate.core_state set running=true where scope_id='${sorted[3].scope}';update kits_live_consent_candidate.core_state set running=false where scope_id='${newcomer.scope}'`);
 await assert.rejects(page(slot,null,101));await assert.rejects(page(slot,'invalid',1));
 assert.equal(await sql("select has_function_privilege('anon','public.kits_exec_discover_review(bigint,text,integer)','execute') or has_function_privilege('authenticated','public.kits_exec_discover_review(bigint,text,integer)','execute') or has_function_privilege('service_role','public.kits_exec_discover_review(bigint,text,integer)','execute')"),'f');
 await sql('delete from kits_exec_review.discovery_snapshot');
 const g=sorted[3];assert.ok(await sql(`select public.kits_exec_claim_review('${g.scope}','${randomUUID()}',0,'${randomUUID()}',${slot}) is not null`) === 't');
 assert.ok(!(await page(slot)).items.some(x=>x.ruleId===g.scope));
 for(const state of ['unconfirmed','paused']){await sql('delete from kits_exec_review.discovery_snapshot');await sql(`update kits_exec_review.attempt set state='${state}',slot_ms=${slot-600000} where scope_id='${g.scope}'`);assert.ok(!(await page(slot)).items.some(x=>x.ruleId===g.scope))}
 await sql('delete from kits_exec_review.discovery_snapshot');await sql(`update kits_live_consent_candidate.core_state set running=false where scope_id='${sorted[4].scope}'`);assert.ok(!(await page(slot)).items.some(x=>x.ruleId===sorted[4].scope));
 // Hold a later product's row lock in a separate transaction. Discovery must
 // fail instead of returning a partial successful page, and its earlier writes
 // must roll back. Once released, the valid product is discoverable again.
 await sql('delete from kits_exec_review.discovery_snapshot');
 await sql(`update kits_live_consent_candidate.core_state set running=true,last_observed_ms=null where scope_id='${sorted[0].scope}';update kits_live_consent_candidate.core_state set running=true where scope_id='${sorted[4].scope}'`);
 const lockQueries=[`select 1 from auth.users where id='${sorted[4].user}' for update`,`select 1 from kitsnode_ads_private.connections where id='${sorted[4].conn}' for update`,`select 1 from kits_live_consent_candidate.rule where id='${sorted[4].scope}' for update`,`select 1 from kits_live_consent_candidate.consent where scope_id='${sorted[4].scope}' for update`,`select 1 from kits_live_consent_candidate.core_state where scope_id='${sorted[4].scope}' for update`,`select pg_advisory_xact_lock(hashtextextended('${sorted[4].user}',0))`];
 for(const lockQuery of lockQueries){
 const client=spawn('psql',['-X','-qAt','-h',socket,'-p','56577','-d','postgres','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});
 const ready=new Promise((resolve,reject)=>{let text='';client.stdout.on('data',chunk=>{text+=chunk;if(text.includes('LOCK_READY'))resolve()});client.on('error',reject);client.on('exit',code=>reject(Error(`lock client exited ${code}`)))});
 client.stdin.write(`begin;${lockQuery};\n\\echo LOCK_READY\n`);
 try{
  await ready;
  await assert.rejects(page(slot),e=>/could not obtain lock|discovery_lock_conflict/.test(e.stderr));
  assert.equal(await sql(`select last_observed_ms is null from kits_live_consent_candidate.core_state where scope_id='${sorted[0].scope}'`),'t');
  const scheduler=createAutobidSchedulerCore({enabled:true,store:{listDue:({scheduledAtMs,cursor,limit})=>page(scheduledAtMs,cursor,limit)},execute:async()=>({status:'skipped',retry:'disabled'}),observe:async()=>{},now:()=>slot+1000});
  const result=await scheduler.run({scheduledAtMs:slot});assert.equal(result.status,'attention');assert.equal(result.reason,'discovery_unavailable');
 }finally{client.stdin.write('rollback;\n\\q\n');client.stdin.end()}
 await new Promise(resolve=>client.once('exit',resolve));
 assert.ok((await page(slot)).items.some(x=>x.ruleId===sorted[4].scope));
 await sql('delete from kits_exec_review.discovery_snapshot');
 await sql(`update kits_live_consent_candidate.core_state set last_observed_ms=null where scope_id='${sorted[0].scope}'`);
 }
 await assert.rejects(sql(`select public.kits_exec_discover_review(${slot},null,1)`),e=>/snapshot_isolation_required/.test(e.stderr));
 await assert.rejects(page(slot-600000));await assert.rejects(page(slot+600000));
 await sql(`update kits_exec_review.discovery_test_time set ms=${slot+999}`);await assert.rejects(page(slot));
 await sql(`update kits_exec_review.discovery_test_time set ms=${slot+60000}`);await assert.rejects(page(slot));
 await sql(`update kits_exec_review.discovery_test_time set ms=${slot+600000}`);await assert.rejects(page(slot));
 // Simulate the database clock crossing the deadline while scanning.
 await sql(`update kits_exec_review.discovery_test_time set ms=${slot+1000};create or replace function kits_exec_review.discovery_test_now() returns timestamptz language plpgsql volatile as $$ declare t bigint;begin update kits_exec_review.discovery_test_time set ms=ms+30000 returning ms into t;return to_timestamp(t/1000.0);end $$`);await assert.rejects(page(slot));
});

test('owner change during capture fails the whole repeatable-read snapshot',async()=>{
 const target=await sql('select id from kits_live_consent_candidate.rule order by id limit 1'),slot=Number(await sql('select slot_ms from kits_exec_review.discovery_snapshot limit 1'))||Number(await sql("select (floor(extract(epoch from clock_timestamp())/600)*600000)::bigint")),newOwner=randomUUID();
 await sql(`delete from kits_exec_review.discovery_snapshot;update kits_exec_review.discovery_clock set last_ms=${slot};update kits_exec_review.discovery_test_time set ms=${slot+1000};create or replace function kits_exec_review.discovery_test_now() returns timestamptz language sql volatile as $$select to_timestamp(ms/1000.0) from kits_exec_review.discovery_test_time$$;insert into auth.users(id,aud) values('${newOwner}','authenticated')`);
 let d=await sql("select pg_get_functiondef('kits_exec_review.discovery_lock_scope(uuid)'::regprocedure)");d=d.replace('IF own IS NULL THEN RETURN; END IF;',`IF own IS NULL THEN RETURN; END IF; IF p_scope='${target}'::uuid THEN PERFORM pg_advisory_xact_lock(42424242); END IF;`);await sql(d);
 const client=spawn('psql',['-X','-qAt','-h',socket,'-p','56577','-d','postgres','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});
 const ready=new Promise((resolve,reject)=>{let text='';client.stdout.on('data',chunk=>{text+=chunk;if(text.includes('LOCK_READY'))resolve()});client.on('error',reject);client.on('exit',code=>reject(Error(`lock client exited ${code}`)))});
 client.stdin.write('begin;select pg_advisory_xact_lock(42424242);\n\\echo LOCK_READY\n');await ready;
 const pending=page(slot).then(value=>({value}),error=>({error}));
 try{
  let waiting=false;for(let i=0;i<50&&!waiting;i++){waiting=(await sql("select exists(select 1 from pg_stat_activity where wait_event='advisory' and query like '%kits_exec_discover_review%')"))==='t';if(!waiting)await new Promise(resolve=>setTimeout(resolve,20))}assert.ok(waiting);
  await sql(`update kits_live_consent_candidate.rule set owner_id='${newOwner}',revision=revision+1 where id='${target}'`);
 }finally{client.stdin.write('rollback;\n\\q\n');client.stdin.end()}
 await new Promise(resolve=>client.once('exit',resolve));const result=await pending;assert.ok(result.error);assert.match(result.error.stderr,/could not serialize|discovery_scope_changed/);
 assert.equal(await sql('select count(*) from kits_exec_review.discovery_snapshot'),'0');
 assert.ok(!(await page(slot)).items.some(x=>x.ruleId===target));
});

test('capture beyond rule limit fails atomically without a snapshot',async()=>{
 const slot=Number(await sql('select slot_ms from kits_exec_review.discovery_snapshot limit 1'));
 await sql(`delete from kits_exec_review.discovery_snapshot;insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) select gen_random_uuid(),r.owner_id,r.connection_id,r.connection_revision,r.account,r.campaign,r.ad_group,r.product,r.min_bid,r.max_bid,r.max_change,r.windows,r.active from (select * from kits_live_consent_candidate.rule limit 1) r cross join generate_series(1,1001)`);
 await assert.rejects(page(slot),e=>/discovery_scan_limit/.test(e.stderr));assert.equal(await sql('select count(*) from kits_exec_review.discovery_snapshot'),'0');
});
