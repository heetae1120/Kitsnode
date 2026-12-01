import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.AUTOBID_LIVE_CONSENT_SOCKET;if(!socket?.includes('/autobid-live-consent.'))throw Error('isolated database required');
const exec=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56560','-d','postgres','-v','ON_ERROR_STOP=1','-c'];const sql=async q=>(await exec('psql',[...args,q],{timeout:10000})).stdout.trim();
const owner='22222222-2222-4222-8222-222222222222',ownerSid='12121212-1212-4212-8212-121212121212',actor='11111111-1111-4111-8111-111111111111',sid='33333333-3333-4333-8333-333333333333',scope='55555555-5555-4555-8555-555555555555',conn='44444444-4444-4444-8444-444444444444';
const version='autobid-live-draft-v2',hash='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c',id=()=>crypto.randomUUID(),q=x=>`'${JSON.stringify(x).replaceAll("'","''")}'::jsonb`;
const rev=async()=>Number(await sql(`select revision from kits_autobid_schedule_private.scope where id='${scope}'`));
const snapshot=async()=>JSON.parse(await sql(`select jsonb_build_object('scopeId',s.id,'revision',s.revision,'account',c.customer_id,'campaign',s.campaign_id,'group',s.group_id,'product',s.product_id,'minBid',t.min_bid,'maxBid',s.max_bid,'maxChange',t.max_change,'windows',s.windows)::text from kits_autobid_schedule_private.scope s join kitsnode_ads_private.connections c on c.id=s.connection_id join autobid_live_draft_review.terms t on t.scope_id=s.id where s.id='${scope}'`));
const call=(action,operation,terms=null,user=owner,session=ownerSid)=>`select coalesce(public.autobid_live_consent_review('${user}','${session}','${scope}','${action}','${operation}',${terms?terms.revision:'null'},${terms?q(terms):'null'},'${version}','${hash}')::text,'null')`;
const guard=async revision=>await sql(`select public.autobid_live_consent_guard_review('${scope}',${revision})`);
test('default OFF and verified owner/session required',async()=>{
 await sql(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}';insert into auth.sessions(id,user_id) values('${ownerSid}','${owner}') on conflict(id) do update set not_after=null;insert into autobid_live_draft_review.terms values('${scope}',3,50,10)`);
 const terms=await snapshot();assert.equal(await sql(call('accept',id(),terms)),'null');
 assert.equal(await sql(`select has_function_privilege('authenticated','public.autobid_live_consent_review(uuid,uuid,uuid,text,uuid,bigint,jsonb,text,text)','execute')`),'f');
 await sql('update autobid_live_draft_review.gate set enabled=true');
 assert.equal(await sql(call('accept',id(),terms,actor,sid)),'null');
 assert.equal(await sql(call('accept',id(),terms,owner,sid)),'null');
 assert.equal(await sql(call('accept',id(),{...terms,maxChange:20})),'null');
 const op=id(),r=JSON.parse(await sql(call('accept',op,terms)));assert.equal(r.mode,'draft_only');assert.equal(r.execution,'disabled');assert.equal(await guard(terms.revision),'t');
 assert.deepEqual(JSON.parse(await sql(`select terms::text from autobid_live_draft_review.event where operation_id='${op}'`)),terms);
 assert.equal(JSON.parse(await sql(call('accept',op,terms))).replayed,true);
});
test('revision and displayed terms are fenced; revoke stays possible while gate OFF',async()=>{
 const terms=await snapshot();await sql(`update autobid_live_draft_review.terms set max_change=20 where scope_id='${scope}'`);assert.equal(await guard(terms.revision),'f');
 assert.equal(await sql(call('accept',id(),terms)),'null');
 const next=await snapshot();assert.equal(JSON.parse(await sql(call('accept',id(),next))).ok,true);assert.equal(await guard(next.revision),'t');
 await sql('update autobid_live_draft_review.gate set enabled=false');assert.equal(await guard(next.revision),'f');assert.equal(JSON.parse(await sql(call('revoke',id()))).ok,true);
 await sql('update autobid_live_draft_review.gate set enabled=true');assert.equal(await guard(next.revision),'f');
 await sql(`update kits_autobid_schedule_private.scope set revision=revision+1 where id='${scope}'`);assert.equal(await sql(call('accept',id(),next)),'null');
});
test('revocation serializes with an in-flight guard and remains revoked after replay',async()=>{
 await sql(`update autobid_live_draft_review.terms set rule_revision=(select revision from kits_autobid_schedule_private.scope where id='${scope}') where scope_id='${scope}'`);const terms=await snapshot(),op=id();assert.equal(JSON.parse(await sql(call('accept',op,terms))).ok,true);
 const hold=sql(`set application_name='live_consent_hold';begin;select public.autobid_live_consent_guard_review('${scope}',${terms.revision});select pg_sleep(0.7);commit`);let ready=false;
 for(let i=0;i<80;i++){if(await sql("select count(*) from pg_stat_activity where application_name='live_consent_hold' and wait_event='PgSleep'")==='1'){ready=true;break}await new Promise(r=>setTimeout(r,20))}assert.equal(ready,true);
 const start=Date.now();assert.equal(JSON.parse(await sql(call('revoke',id()))).ok,true);assert.ok(Date.now()-start>=250);await hold;
 assert.equal(JSON.parse(await sql(call('accept',op,terms))).replayed,true);assert.equal(await guard(terms.revision),'f');
});
