'use strict';
// Separate authenticated local protocol; no listening port, credentials, shell
// commands, arbitrary URLs, budgets or profile edits enter this interface.
const fs=require('node:fs/promises'),path=require('node:path');
const {createHmac,timingSafeEqual,createHash,randomUUID}=require('node:crypto');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const keys=['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision'];
const validTarget=t=>exact(t,keys)&&uuid(t.connectionId)&&uuid(t.profileId)&&Number.isSafeInteger(t.expectedProfileRevision)&&t.expectedProfileRevision>0&&['campaignId','groupId','productId'].every((k,i)=>typeof t[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(t[k]));
const sign=(key,payload)=>createHmac('sha256',Buffer.from(key,'hex')).update(payload).digest('hex');
const packet=(key,value)=>{const payload=JSON.stringify(value);return JSON.stringify({payload,mac:sign(key,payload)});};
function describeControlRequest({action,target,profile}){
 const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
 const period=profile.schedule?.mode==='dated'?profile.schedule.startDate+' ~ '+profile.schedule.endDate:'매주 반복';
 const windows=(profile.settings?.windows??[]).map(w=>'월화수목금토일'[w.day]+' '+clock(w.startMinute)+'~'+clock(w.endMinute)).join('\n');
 return [String(profile.productName??target.productId).slice(0,160),'저장 설정: '+String(profile.name??'').slice(0,100)+' · 버전 '+profile.revision,'운영 기간: '+period,windows,action==='start'?'기존 저장 조건으로 운영을 시작합니다. 광고비가 발생할 수 있습니다.':'이 상품이 속한 캠페인 전체의 광고·자동입찰·예약을 종료합니다. 그룹·소재 스위치는 유지합니다.'].join('\n');
}
async function safeDirectory(root){
 if(typeof root!=='string'||!path.isAbsolute(root)||path.resolve(root)===path.parse(path.resolve(root)).root)throw Error('invalid_directory');
 const absolute=path.resolve(root),base=path.parse(absolute).root;let part=base;
 for(const name of absolute.slice(base.length).split(path.sep).filter(Boolean)){part=path.join(part,name);const s=await fs.lstat(part);if(!s.isDirectory()||s.isSymbolicLink()||path.resolve(await fs.realpath(part)).toLowerCase()!==part.toLowerCase())throw Error('invalid_directory');}
}
async function atomic(file,text){const temp=file+'.'+randomUUID()+'.tmp';await fs.writeFile(temp,text,{flag:'wx',mode:0o600});await fs.rename(temp,file);}
async function regular(file,max=16384){const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.size>max)throw Error('invalid_file');return fs.readFile(file,'utf8');}
function createRuiControlHost({configPath,getSession,readTarget,readState,execute,confirm,now=Date.now}={}){
 if(![getSession,readTarget,readState,execute,confirm,now].every(f=>typeof f==='function'))throw Error('invalid_control_host');
 let stopped=false,busy=false,timer;
 const sessionOK=(s,c)=>uuid(s?.actorId)&&s.actorId===c.actorId&&uuid(s.sessionId)&&Number.isSafeInteger(s.expiresAtMs)&&s.expiresAtMs>now();
 const identical=(a,b)=>a&&b&&['actorId','sessionId','token','expiresAtMs'].every(k=>a[k]===b[k]);
 const targetHash=target=>createHash('sha256').update(JSON.stringify(target)).digest('hex');
 async function runOnce(){
  if(stopped||busy)return;busy=true;
  try{
   const c=JSON.parse(await regular(configPath,8192));
   if(!exact(c,['version','enabled','actorId','key','queueRoot'])||c.version!==1||c.enabled!==true||!uuid(c.actorId)||!/^[a-f0-9]{64}$/.test(c.key))return;
   await safeDirectory(c.queueRoot);
   const s=await getSession();
   const marker=packet(c.key,{version:1,checkedAtMs:now(),authenticated:sessionOK(s,c),actorId:sessionOK(s,c)?s.actorId:null,sessionId:sessionOK(s,c)?s.sessionId:null,busy:false});
   await atomic(path.join(c.queueRoot,'host.json'),marker);
   const names=(await fs.readdir(c.queueRoot)).filter(n=>/^[a-f0-9-]{36}\.request\.json$/.test(n)).sort();if(names.length>100)throw Error('queue_limit');
   for(const name of names){
    const id=name.slice(0,36);if(!uuid(id))continue;
    const resultPath=path.join(c.queueRoot,id+'.response.json');
    try{await fs.lstat(resultPath);continue;}catch(e){if(e.code!=='ENOENT')throw e;}
    let q;try{const e=JSON.parse(await regular(path.join(c.queueRoot,name)));if(!exact(e,['payload','mac'])||typeof e.payload!=='string'||!/^[a-f0-9]{64}$/.test(e.mac)||!timingSafeEqual(Buffer.from(e.mac,'hex'),Buffer.from(sign(c.key,e.payload),'hex')))continue;q=JSON.parse(e.payload);}catch{continue;}
    if(!exact(q,['version','id','actorId','sessionId','createdAtMs','expiresAtMs','action','target'])||q.version!==1||q.id!==id||q.actorId!==c.actorId||!uuid(q.sessionId)||!['status','start','stop'].includes(q.action)||!validTarget(q.target)||!Number.isSafeInteger(q.createdAtMs)||!Number.isSafeInteger(q.expiresAtMs)||q.createdAtMs>now()+10000||q.expiresAtMs<=q.createdAtMs||q.expiresAtMs-q.createdAtMs>600000)continue;
    // A durable consumed marker precedes dialogs and all external effects. A
    // crash/unknown result is never retried merely because the same job polls.
    await fs.writeFile(resultPath,packet(c.key,{version:1,id,state:'uncertain',reason:'interrupted_or_processing',action:q.action}),{flag:'wx',mode:0o600});
    let issued=false;let result={version:1,id,action:q.action,state:'unavailable',reason:'unavailable'};
    try{
     const owner=await getSession();
     const current=async()=>{const a=await getSession();if(stopped||q.expiresAtMs<=now()||!sessionOK(a,c)||a.sessionId!==q.sessionId||!identical(a,owner))throw Error('session_or_request_expired');const fresh=JSON.parse(await regular(configPath,8192));if(JSON.stringify(fresh)!==JSON.stringify(c))throw Error('control_disabled');};
     await current();const before=await readTarget(q.target);await current();if(!before||before.id!==q.target.profileId||before.revision!==q.target.expectedProfileRevision||before.selected!==true||['campaignId','groupId','productId'].some(k=>before[k]!==q.target[k]))throw Error('profile_changed');
     if(q.action==='status'){
      const raw=await readState(q.target);await current();const state=Object.fromEntries(['groupEnabled','automationRunning','inFlight','observedAtMs'].filter(k=>Object.hasOwn(raw??{},k)).map(k=>[k,raw[k]]));if(typeof state.groupEnabled!=='boolean'||typeof state.automationRunning!=='boolean'||typeof state.inFlight!=='boolean'||!Number.isSafeInteger(state.observedAtMs)||state.observedAtMs>now()||now()-state.observedAtMs>45000)throw Error('state_unavailable');result={version:1,id,action:q.action,state:'ready',checkedAtMs:now(),target:q.target,observed:state};
     }else{
      if(await confirm({action:q.action,target:q.target,profile:structuredClone(before),expiresAtMs:q.expiresAtMs})!==true)throw Error('operator_declined');
      await current();const after=await readTarget(q.target);await current();if(targetHash(before)!==targetHash(after))throw Error('profile_changed');
      issued=true;const execution=await execute({action:q.action,target:q.target,operationId:id});await current();
      const confirmed=execution?.status==='ready'&&execution.actorId===owner.actorId&&execution.sessionId===owner.sessionId&&execution.connectionId===q.target.connectionId&&execution.productId===q.target.productId&&execution.profileId===q.target.profileId&&execution.profileRevision===q.target.expectedProfileRevision&&(q.action==='start'?execution.advertisingScheduleArmed===true:(execution.groupOffConfirmed===true||execution.campaignOffConfirmed===true));
      result={version:1,id,action:q.action,state:confirmed?'confirmed':'uncertain',...(confirmed?{outcome:q.action==='start'?'schedule_armed':'off_confirmed'}:{}),checkedAtMs:now(),target:q.target,...(confirmed?{}:{reason:'execution_unconfirmed'})};
     }
    }catch(error){if(issued)result.state='uncertain';const reasons=['operator_declined','session_or_request_expired','control_disabled','profile_changed'];result.reason=reasons.includes(error?.message)?error.message:'unavailable';}
    await atomic(resultPath,packet(c.key,result));
    break;
   }
  }catch{/* Control configuration/queue failures must not interrupt local ads. */}
  finally{busy=false;}
 }
 return {runOnce,start(){if(stopped||timer)return;timer=setInterval(()=>void runOnce(),3000);timer.unref?.();void runOnce();},stop(){stopped=true;clearInterval(timer);timer=null;}};
}
module.exports={createRuiControlHost,validTarget,packet,sign,describeControlRequest};
