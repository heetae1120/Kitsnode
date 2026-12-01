import {randomUUID} from 'node:crypto';

// Trusted server-side coordinator only. It configures neither a timer nor an
// HTTP route, credentials, a provider, or a database. `scheduledAtMs` must be
// the ORIGINAL scheduled 10-minute boundary supplied by the trusted host, not
// client input or a timestamp synthesized after a delayed wakeup. The store
// must independently derive/recheck the due slot from database time and enforce
// owner/consent/stop/limits. Executor's durable DB claim is the cross-process
// duplicate fence; this process-local set only rejects duplicate list entries.
const SLOT_MS=600000;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const cursorOK=x=>x===null||(typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x));
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const allowed=new Set(['applied','unchanged','skipped','blocked','paused','unconfirmed']);
const counts=()=>({discovered:0,attempted:0,applied:0,unchanged:0,skipped:0,blocked:0,paused:0,unconfirmed:0,duplicates:0});
const answer=(status,reason,c=counts())=>Object.freeze({status,reason,retry:'disabled',counts:Object.freeze({...c})});

/** Return enabled=false by default and never build actual I/O. */
export function createAutobidSchedulerCore({enabled=false,store,execute,observe,now=Date.now,newId=randomUUID,pageSize=100,maxRules=1000,maxLatenessMs=60000}={}){
 if(enabled!==true)return Object.freeze({run:async()=>answer('blocked','disabled')});
 if(typeof store?.listDue!=='function'||![execute,observe,now,newId].every(f=>typeof f==='function')||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||!Number.isSafeInteger(maxRules)||maxRules<1||maxRules>1000||!Number.isSafeInteger(maxLatenessMs)||maxLatenessMs<1||maxLatenessMs>=SLOT_MS)throw TypeError('invalid_dependencies');
 return Object.freeze({async run({scheduledAtMs}={}){
  const c=counts();let last=-1;
  const clock=()=>{try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last)return null;last=t;return t}catch{return null}};
  if(!Number.isSafeInteger(scheduledAtMs)||scheduledAtMs<0||scheduledAtMs%SLOT_MS!==0||scheduledAtMs>Number.MAX_SAFE_INTEGER-SLOT_MS)return answer('blocked','invalid_schedule',c);
  const t=clock();if(t===null)return answer('attention','clock_unavailable',c);
  // Late/future events are recorded but never converted into a new tick.
  const eligible=()=>last!==null&&last>=scheduledAtMs&&last<scheduledAtMs+maxLatenessMs&&last<scheduledAtMs+SLOT_MS;
  if(!eligible()){
   try{await observe({event:'tick_missed',scheduledAtMs})}catch{return answer('attention','observation_unavailable',c)}
   return answer('attention','missed_tick',c);
  }
  try{await observe({event:'tick_started',scheduledAtMs})}catch{return answer('attention','observation_unavailable',c)}
  let cursor=null,reason=null;const seenCursor=new Set(),seenRule=new Set();
  while(true){
   const before=clock();if(before===null){reason='clock_unavailable';break}if(!eligible()){reason='deadline_exceeded';break}
   let page;try{page=await store.listDue({scheduledAtMs,cursor,limit:Math.min(pageSize,maxRules-c.discovered)})}catch{reason='discovery_unavailable';break}
   if(!exact(page,['slotMs','items','nextCursor'])||page.slotMs!==scheduledAtMs||!Array.isArray(page.items)||page.items.length>Math.min(pageSize,maxRules-c.discovered)||!cursorOK(page.nextCursor)||(page.nextCursor!==null&&page.items.length===0)||page.items.some(x=>!exact(x,['ruleId','ruleVersion'])||!uuid(x.ruleId)||!Number.isSafeInteger(x.ruleVersion)||x.ruleVersion<0)){reason='invalid_page';break}
   // Refuse a cursor cycle before executing any entry from the affected page.
   if(page.nextCursor!==null&&(page.nextCursor===cursor||seenCursor.has(page.nextCursor))){reason='invalid_page';break}
   if(cursor!==null)seenCursor.add(cursor);
   for(const item of page.items){
    const current=clock();if(current===null){reason='clock_unavailable';break}if(!eligible()){reason='deadline_exceeded';break}
    c.discovered++;
    const key=item.ruleId.toLowerCase();if(seenRule.has(key)){c.duplicates++;continue}seenRule.add(key);
    let slotId;try{slotId=newId()}catch{c.unconfirmed++;continue}if(!uuid(slotId)){c.unconfirmed++;continue}
    let out;try{c.attempted++;out=await execute({ruleId:item.ruleId,ruleVersion:item.ruleVersion,slotId,expectedSlotMs:scheduledAtMs})}catch{out=null}
    const status=out?.retry==='disabled'&&allowed.has(out.status)?out.status:'unconfirmed';c[status]++;
   }
   if(reason)break;
   if(page.nextCursor===null)break;
   if(c.discovered>=maxRules){reason='capacity_exceeded';break}
   cursor=page.nextCursor;
  }
  const finished=clock();if(!reason&&finished===null)reason='clock_unavailable';
  if(!reason&&!eligible())reason='deadline_exceeded';
  if(!reason&&(c.unconfirmed||c.blocked||c.paused||c.duplicates))reason='results_need_attention';
  const outcome=answer(reason?'attention':'completed',reason||'complete',c);
  try{await observe({event:'tick_finished',scheduledAtMs,status:outcome.status,reason:outcome.reason,counts:outcome.counts})}catch{return answer('attention','observation_unavailable',c)}
  return outcome;
 }});
}

// Independent caller must periodically persist/read genuine completion records;
// this pure function does not start a timer or prove writes or rank performance.
export function assessAutobidSchedulerHealth({nowMs,lastCompletedAtMs,lastStatus,allowedLagMs=1200000}={}){
 if(!Number.isSafeInteger(nowMs)||nowMs<0||!Number.isSafeInteger(allowedLagMs)||allowedLagMs<SLOT_MS||allowedLagMs>86400000)return {status:'attention',reason:'observation_unavailable'};
 if(lastCompletedAtMs===null||lastCompletedAtMs===undefined)return {status:'attention',reason:'missing_ticks'};
 if(!Number.isSafeInteger(lastCompletedAtMs)||lastCompletedAtMs<0||lastCompletedAtMs>nowMs)return {status:'attention',reason:'observation_unavailable'};
 if(nowMs-lastCompletedAtMs>allowedLagMs)return {status:'attention',reason:'missing_ticks'};
 if(lastStatus==='attention')return {status:'attention',reason:'last_tick_attention'};
 return lastStatus==='completed'?{status:'healthy',reason:'recent_completion'}:{status:'attention',reason:'observation_unavailable'};
}
