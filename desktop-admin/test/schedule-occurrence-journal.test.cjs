'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createScheduleOccurrenceJournal}=require('../schedule-occurrence-journal.cjs');
const at=x=>Date.parse(x+'+09:00');
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-occurrence-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let time=at('2026-12-10T09:00:00');const record={actorId:'11111111-1111-4111-8111-111111111111',armId:'22222222-2222-4222-8222-222222222222',scope:{connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},profileId:'44444444-4444-4444-8444-444444444444',profileRevision:1,armedAtMs:time,updatedAtMs:time,phase:'off_confirmed',reason:null,schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'stop_ad'},windows:[{day:3,startMinute:600,endMinute:660}]};const journal=createScheduleOccurrenceJournal({root,now:()=>time});const base=path.join(root,record.actorId,'업체-'+record.scope.connectionId,'실행기록','광고회차');return {record,journal,clock:v=>time=at(v),rows:async()=>{const rows=[];for(const entry of await fs.readdir(base)){if(!/^\d{4}-/.test(entry))continue;for(const name of await fs.readdir(path.join(base,entry)))if(name.endsWith('.json'))rows.push(JSON.parse(await fs.readFile(path.join(base,entry,name),'utf8')));}return rows;}};}
test('weekly schedule has separate dated cycles, durable start/end and no duplicate notices after restart',async t=>{const f=await fixture(t),r=f.record;await f.journal.observe([r]);f.clock('2026-12-10T10:00:02');r.phase='running';await f.journal.provider(r,{servingEligible:true});await f.journal.provider(r,{servingEligible:true});f.clock('2026-12-10T11:00:03');r.phase='off_confirmed';r.updatedAtMs=at('2026-12-10T11:00:03');await f.journal.observe([r]);f.clock('2026-12-17T10:00:02');r.phase='running';await f.journal.provider(r,{servingEligible:true});const rows=await f.rows(),first=rows.find(x=>x.events.some(e=>e.type==='ended')),next=rows.find(x=>x.scheduledStartAtMs===at('2026-12-17T10:00:00'));assert.ok(first&&next);assert.notEqual(first.id,next.id);assert.deepEqual(first.events.map(e=>e.type),['started','ended']);assert.equal(next.events.filter(e=>e.type==='started').length,1);});
test('paused material is a recorded failed start, never a successful start; later eligibility can confirm it',async t=>{const f=await fixture(t);await f.journal.observe([f.record]);f.clock('2026-12-10T10:00:02');f.record.phase='running';await f.journal.provider(f.record,{servingEligible:false,adStatus:'PAUSED'});await f.journal.provider(f.record,{servingEligible:false,adStatus:'PAUSED'});let row=(await f.rows()).find(x=>x.events.length);assert.deepEqual(row.events.map(e=>[e.type,e.reason]),[['failed','ad_not_eligible']]);await f.journal.provider(f.record,{servingEligible:true});row=(await f.rows()).find(x=>x.events.length);assert.deepEqual(row.events.map(e=>e.type),['failed','started']);});
test('a newly held tracked registration reports once and cannot manufacture later weekly failures',async t=>{
 const f=await fixture(t);await f.journal.observe([f.record]);f.clock('2026-12-10T10:00:02');f.record.phase='hold';f.record.reason='session_changed';await f.journal.observe([f.record]);
 const first=(await f.rows()).flatMap(r=>r.events);assert.equal(first.length,1);assert.equal(first[0].reason,'session_changed');f.clock('2026-12-17T12:00:00');await f.journal.observe([f.record]);assert.deepEqual((await f.rows()).flatMap(r=>r.events),first);
});
test('first observation of old stopped or held records is a baseline, including legacy markers',async t=>{
 for(const phase of ['hold','disarmed']){const f=await fixture(t);f.record.armedAtMs-=86400000;f.record.updatedAtMs-=86400000;f.record.phase=phase;f.record.reason=phase==='hold'?'session_changed':'manual_disarmed';await f.journal.observe([f.record]);assert.equal((await f.rows()).length,0);f.clock('2026-12-24T12:00:00');await f.journal.observe([f.record]);assert.equal((await f.rows()).length,0);}
});

test('bid-only recurring rule ends with bid-stop evidence and never reports group OFF',async t=>{
 const f=await fixture(t),r=f.record;r.schedule.endAction='bid_only';const p={id:r.profileId,revision:1,selected:true,campaignId:r.scope.campaignId,groupId:r.scope.groupId,productId:r.scope.productId,settings:{windows:r.windows},schedule:r.schedule};
 const product={productId:r.scope.productId,execution:{running:true,inFlight:false,blockReason:'outside_window'},advertising:{state:'ON_AIR',reason:'ELIGIBLE'}};
 const observe=async ms=>{f.clock(ms);await f.journal.observeBidOnly({actorId:r.actorId,connectionId:r.scope.connectionId,profiles:[p],products:[product],observedAtMs:at(ms)});};
 await observe('2026-12-10T09:00:00');product.execution.blockReason='already_running';await observe('2026-12-10T10:00:03');product.execution.blockReason='outside_window';await observe('2026-12-10T11:00:04');
 const row=(await f.rows()).find(x=>x.events.some(e=>e.type==='ended'));assert.deepEqual(row.events.map(e=>e.type),['started','ended']);assert.equal(row.events[1].evidence,'bid_stopped_ad_unchanged');assert.ok(!JSON.stringify(row).includes('group_off_confirmed'));
});

test('recovery OFF does not turn missed weekly windows into successful completions',async t=>{
 const f=await fixture(t);await f.journal.observe([f.record]);f.clock('2026-12-24T12:00:00');f.record.phase='off_confirmed';f.record.updatedAtMs=at('2026-12-24T12:00:00');await f.journal.observe([f.record]);
 const past=(await f.rows()).filter(x=>x.scheduledEndAtMs<=f.record.updatedAtMs);assert.ok(past.length>=3);assert.ok(past.every(x=>!x.events.some(e=>e.type==='ended')));assert.ok(past.every(x=>x.events.some(e=>e.reason==='missed_start')));
 assert.ok(past.some(x=>x.events.some(e=>e.reason==='start_unconfirmed_off_confirmed')));
});

test('continuous midnight operation keeps dated identities stable and marks daily closure without inventing OFF',async t=>{
 const f=await fixture(t),r=f.record;r.windows=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440}));await f.journal.observe([r]);f.clock('2026-12-10T10:00:00');r.phase='running';await f.journal.provider(r,{servingEligible:true});f.clock('2026-12-11T00:00:03');await f.journal.provider(r,{servingEligible:true});const rows=await f.rows(),previous=rows.find(x=>x.scheduledStartAtMs===at('2026-12-10T00:00:00')),next=rows.find(x=>x.scheduledStartAtMs===at('2026-12-11T00:00:00'));assert.equal(previous.events.find(e=>e.type==='ended').evidence,'continuing_ad_unchanged');assert.ok(next.events.some(e=>e.type==='started'));assert.notEqual(previous.id,next.id);assert.ok(!JSON.stringify(rows).includes('group_off_confirmed'));
});

test('a recovered hold reopens the original occurrence and reports progress and resolution once before the real end',async t=>{
 const f=await fixture(t),r=f.record;r.sessionId='55555555-5555-4555-8555-555555555555';await f.journal.observe([r]);
 f.clock('2026-12-10T10:00:02');r.phase='running';await f.journal.provider(r,{servingEligible:true});
 f.clock('2026-12-10T10:05:00');r.phase='hold';r.reason='session_changed';await f.journal.observe([r]);
 f.clock('2026-12-10T10:06:00');await f.journal.recovery(r,'progress','session_changed');await f.journal.recovery(r,'progress','session_changed');
 r.phase='running';r.reason=null;await f.journal.observe([r]);await f.journal.recovery(r,'resolved','session_changed');await f.journal.recovery(r,'resolved','session_changed');
 f.clock('2026-12-10T11:00:03');r.phase='off_confirmed';r.updatedAtMs=at('2026-12-10T11:00:03');await f.journal.observe([r]);
 const row=(await f.rows()).find(x=>x.events.some(e=>e.type==='started'));
 assert.equal(row.events.filter(e=>e.evidence==='recovery_progress').length,1);assert.equal(row.events.filter(e=>e.evidence==='recovery_resolved').length,1);assert.equal(row.events.filter(e=>e.type==='ended').length,1);
});

test('a budget shutdown records one verified early end with the original reservation and actual confirmation time', async t => {
 const f = await fixture(t), r = f.record;
 await f.journal.observe([r]);
 r.phase = 'running';
 f.clock('2026-12-10T10:00:06');
 await f.journal.provider(r, {servingEligible:true});
 r.lastBoundaryAtMs = at('2026-12-10T10:15:02');
 r.updatedAtMs = at('2026-12-10T10:15:10');
 r.phase = 'disarmed';
 r.reason = 'daily_budget_reached';
 f.clock('2026-12-10T10:15:15');
 await f.journal.observe([r]);
 await f.journal.observe([r]);
 const row = (await f.rows()).find(row => row.events.some(event => event.type === 'started'));
 assert.equal(row.scheduledEndAtMs, at('2026-12-10T11:00:00'));
 assert.equal(row.phase, 'ended');
 assert.deepEqual(row.events.map(event => event.type), ['started','ended']);
 assert.equal(row.events[1].reason, 'daily_budget_reached');
 assert.equal(row.events[1].evidence, 'campaign_group_ad_off_confirmed');
 assert.equal(row.events[1].eventAtMs, r.updatedAtMs);
});
