// Server-side only. The verifier reloads the event from its trusted source.
// No client-supplied evidence or recipient is accepted.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stages=new Set(['review_required','revocation_confirmed','cleanup_complete','cleanup_blocked']);
const isUuid=s=>typeof s==='string'&&uuid.test(s);
const headings={review_required:'광고계정 권한 확인 필요',revocation_confirmed:'광고계정 권한 해제 확인',cleanup_complete:'광고 데이터 정리 완료',cleanup_blocked:'광고 데이터 정리 확인 필요'};
const steps={review_required:'해당 연결을 일시 중지하고 권한을 다시 확인해 주세요.',revocation_confirmed:'해당 연결의 수집이 중지됐어요. 데이터 정리 완료 여부는 인트라넷에서 확인해 주세요.',cleanup_complete:'확인된 해당 연결의 데이터 정리가 완료됐어요.',cleanup_blocked:'연결은 중지된 상태예요. 공유 데이터 등 정리를 막은 항목을 확인해 주세요.'};
const d1Result=r=>r?.meta?.changes===1;
export function createRevocationOutbox(db){
 return {
  async put(key,caseId,stage,channel,at){
   return d1Result(await db.prepare("INSERT OR IGNORE INTO kits_ads_revocation_notices(id,case_id,stage,channel,observed_at,state) VALUES(?,?,?,?,?,'pending')").bind(key,caseId,stage,channel,at).run());
  },
  async get(key){return db.prepare('SELECT * FROM kits_ads_revocation_notices WHERE id=?').bind(key).first();},
  async claim(key,at){return d1Result(await db.prepare("UPDATE kits_ads_revocation_notices SET state='sending',attempted_at=? WHERE id=? AND state='pending'").bind(at,key).run());},
  async finish(key,state){return d1Result(await db.prepare("UPDATE kits_ads_revocation_notices SET state=? WHERE id=? AND state='sending'").bind(state,key).run());},
  async expireUnconfirmed(before){return (await db.prepare("UPDATE kits_ads_revocation_notices SET state='uncertain' WHERE state='sending' AND attempted_at<?").bind(before).run())?.meta?.changes??0;}
 };
}
export function createRevocationNotices({outbox,verifyEvent,publishIntranet,sendMail,now=Date.now}){
 if(!outbox||![verifyEvent,publishIntranet,sendMail,now].every(f=>typeof f==='function'))throw Error('misconfigured');
 return {
  async enqueue(eventRef){
   if(!isUuid(eventRef))return [];
   const e=await verifyEvent(eventRef);
   if(!e||!isUuid(e.caseId)||!stages.has(e.stage)||!Number.isSafeInteger(e.observedAt)||e.observedAt<=0||e.observedAt>now())return [];
   if(e.stage==='revocation_confirmed'&&(e.exactGrantVerified!==true||e.collectionStopped!==true))return [];
   if(e.stage==='cleanup_complete'&&(e.exactGrantVerified!==true||e.cleanupVerified!==true))return [];
   if(e.stage==='cleanup_blocked'&&e.collectionStopped!==true)return [];
   // Report every meaningful state; email only for an actual confirmed revocation.
   const channels=e.stage==='revocation_confirmed'?['intranet','email']:['intranet'];
   const keys=[];
   for(const channel of channels){
    const key=`${e.caseId}:${e.stage}:${channel}`;
    await outbox.put(key,e.caseId,e.stage,channel,e.observedAt);keys.push(key);
   }
   return keys;
  },
  async deliver(key){
   if(typeof key!=='string'||key.length>100)return 'unavailable';
   const entry=await outbox.get(key);
   if(!entry||entry.state!=='pending'||!isUuid(entry.case_id)||!stages.has(entry.stage)||
      !['email','intranet'].includes(entry.channel)||entry.channel==='email'&&entry.stage!=='revocation_confirmed')return 'not_pending';
   if(await outbox.claim(key,now())!==true)return 'not_pending';
   const msg={id:key,caseId:entry.case_id,title:headings[entry.stage],body:steps[entry.stage],observedAt:entry.observed_at};
   let state='uncertain';
   try{
    const result=await (entry.channel==='email'?sendMail(msg):publishIntranet({...msg,team:'sera'}));
    if(result==='accepted')state='sent';
    if(result==='rejected')state='rejected';
   }catch{/* A possibly accepted delivery is not repeated by automation. */}
   await outbox.finish(key,state);
   return state;
  }
 };
}
