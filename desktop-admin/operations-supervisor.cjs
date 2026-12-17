'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {validExposureObservationRecord}=require('./exposure-observation-ledger.cjs');
const {sanitizeRankCollectionReason}=require('./foreground-rank-collection-host.cjs');
const {validAdvertisingScheduleRecord}=require('./advertising-schedule-host.cjs');
const {createScheduleOccurrenceJournal}=require('./schedule-occurrence-journal.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const text=(x,max=120)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):null;
const integer=(x,max=1000000000)=>Number.isSafeInteger(x)&&x>=0&&x<=max?x:null;
const code=x=>typeof x==='string'&&/^[a-z0-9_]{1,100}$/.test(x)?x:null;
const validSession=(s,t)=>uuid(s?.actorId)&&uuid(s?.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&stamp(s.expiresAtMs)&&s.expiresAtMs>t;
const identity=s=>[s.actorId,s.sessionId,s.token,s.expiresAtMs].join(':');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const localDate=ms=>new Date(ms+32400000).toISOString().slice(0,10);
const localTime=ms=>new Date(ms+32400000).toISOString().replace('T',' ').replace('Z','')+' KST';
const money=x=>x===null?'미확인':`${x.toLocaleString('ko-KR')}원`;
const line=x=>String(x??'미확인').replace(/[\r\n|`<>]/g,' ');
const alertLabels={status_unavailable:'광고 상태 확인 필요',daily_budget_reached:'일 예산 도달',execution_attention:'자동입찰 실행 확인 필요'};
const rankReasonLabels={paired_refresh_cadence_exceeds_freshness:'관측 두 회의 신선도 유지를 위한 수집 주기 확인 필요',access_restricted:'검색 접근 제한',access_restricted_cooldown:'검색 접근 제한으로 재시도 대기',source_unavailable:'순위 수집 연결 확인 필요',navigation_blocked:'검색 페이지 이동 차단',target_not_observed:'조회 범위에서 광고 미관측',profile_changed:'저장 설정 변경',outside_window:'설정한 수집 시간 밖',unsupported_context:'미지원 기기·검색 지면',capture_unavailable:'검색 결과 수집 확인 필요'};
const supervisorDiagnosticStages=Object.freeze(['accounts','profiles','portfolio','profiles_validation','portfolio_validation','exposure_history','report_history','report_write','exposure_write']);
const supervisorDiagnosticReasons=Object.freeze(['accounts_unavailable','profiles_unavailable','portfolio_unavailable','portfolio_timeout','response_invalid','exposure_history_unavailable','report_history_unavailable','report_write_failed','exposure_write_failed','observation_timeout','context_changed','unavailable']);
const stageReasons={accounts:'accounts_unavailable',profiles:'profiles_unavailable',portfolio:'portfolio_unavailable',profiles_validation:'response_invalid',portfolio_validation:'response_invalid',exposure_history:'exposure_history_unavailable',report_history:'report_history_unavailable',report_write:'report_write_failed',exposure_write:'exposure_write_failed'};
const exposureFields=['schemaVersion','label','measurement','episodeId','actorId','connectionId','campaignId','groupId','productId','profileId','profileRevision','ruleId','ruleVersion','controlVersion','automationOnConfirmedAtMs','startTimeBasis','groupOnConfirmedAtMs','groupServingEligibleAtConfirmation','actualAdvertisingActivatedAtMs','actualFirstImpressionAtMs','firstObservedAtMs','elapsedMs','elapsedFromGroupOnConfirmationMs','keyword','rank','device','surface','sourceContract','observationState','episodeState','endedAtMs'];
function safeExposure(value,actorId,connectionId){
 if(!validExposureObservationRecord(value)||value.actorId!==actorId||value.connectionId!==connectionId)return null;
 const copy=Object.fromEntries(exposureFields.map(k=>[k,value[k]]));for(const k of ['scheduledWindowStartsAtMs','elapsedFromScheduledWindowMs'])if(Object.hasOwn(value,k))copy[k]=value[k];if(Object.values(copy).some(x=>typeof x==='object'&&x!==null||typeof x==='string'&&x.length>160))return null;return copy;
}
function safeSettings(value){
 if(!value||typeof value!=='object'||!Array.isArray(value.windows)||value.windows.length>42)return null;
 const minBid=integer(value.minBid,100000),maxBid=integer(value.maxBid,100000),maxChange=integer(value.maxChange,100000);
 if(minBid===null||maxBid===null||maxChange===null||minBid<50||minBid>maxBid||minBid%10||maxBid%10||maxChange<10||maxChange%10)return null;
 const windows=[];
 for(const w of value.windows){if(!w||!Number.isInteger(w.day)||w.day<0||w.day>6||!Number.isInteger(w.startMinute)||w.startMinute<0||w.startMinute>1439||!Number.isInteger(w.endMinute)||w.endMinute<=w.startMinute||w.endMinute>1440||!Number.isInteger(w.pcRank)||w.pcRank<1||w.pcRank>3||!Number.isInteger(w.mobileRank)||w.mobileRank<1||w.mobileRank>4||integer(w.maxBid,100000)===null||w.maxBid<minBid||w.maxBid>maxBid||w.maxBid%10)return null;windows.push({day:w.day,startMinute:w.startMinute,endMinute:w.endMinute,pcRank:w.pcRank,mobileRank:w.mobileRank,maxBid:w.maxBid});}
 return {minBid,maxBid,maxChange,dailyBudget:integer(value.dailyBudget),windows};
}
function profile(value){
 if(!uuid(value?.id)||!id(value.campaignId,'cmp')||!id(value.groupId,'grp')||!id(value.productId,'nad')||!Number.isSafeInteger(value.revision)||value.revision<1||typeof value.selected!=='boolean')throw Error('invalid_profiles');
 const settings=safeSettings(value.settings),s=value.schedule;
 if(!settings||!s||!['weekly','dated'].includes(s.mode)||!['bid_only','stop_ad'].includes(s.endAction)||!['shopping','integrated'].includes(value.searchSurface)||!['pc','mobile','both'].includes(value.device))throw Error('invalid_profiles');
 const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
 if(s.mode==='weekly'?(s.startDate!==null||s.endDate!==null):(!date(s.startDate)||!date(s.endDate)||s.startDate>s.endDate))throw Error('invalid_profiles');
 return {id:value.id,campaignId:value.campaignId,groupId:value.groupId,productId:value.productId,revision:value.revision,name:text(value.name,80),selected:value.selected,representativeKeyword:text(value.representativeKeyword,100),searchSurface:value.searchSurface,device:value.device,settings,schedule:{mode:s.mode,startDate:s.startDate,endDate:s.endDate,endAction:s.endAction}};
}
function product(value){
 if(!id(value?.productId,'nad'))throw Error('invalid_products');const s=value.state;
 const a=value.advertising,advertising=a&&['ON_AIR','OFF_AIR','CHECK_REQUIRED'].includes(a.state)&&typeof a.reason==='string'&&/^[A-Z_]{1,100}$/.test(a.reason)&&stamp(a.observedAtMs)?{state:a.state,reason:a.reason,observedAtMs:a.observedAtMs}:null;
 return {advertising,productId:value.productId,name:text(value.name),campaignName:text(value.campaignName),groupName:text(value.groupName),currentBid:integer(value.currentBid,100000),providerStatus:text(value.providerStatus,80),execution:s&&typeof s.running==='boolean'?{running:s.running,inFlight:typeof s.inFlight==='boolean'?s.inFlight:null,blockReason:code(s.blockReason),stopReason:code(s.stopReason),spendWon:integer(s.spendWon),dailyBudgetWon:integer(s.dailyBudgetWon),observedAtMs:stamp(s.observedAtMs)?s.observedAtMs:null}:null};
}

// No display labels are used in paths. Each existing ancestor and destination
// is checked for links/junctions, and writes use fresh exclusive temporary files.
async function ensureDirectory(target){
 const absolute=path.resolve(target),root=path.parse(absolute).root,parts=absolute.slice(root.length).split(path.sep).filter(Boolean);let cursor=root;
 for(const part of parts){cursor=path.join(cursor,part);let s;try{s=await fs.lstat(cursor);}catch(e){if(e.code!=='ENOENT')throw e;await fs.mkdir(cursor,{mode:0o700});s=await fs.lstat(cursor);}if(s.isSymbolicLink()||!s.isDirectory())throw Error('unsafe_report_path');}
 return fs.realpath(absolute);
}
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
async function checkedFile(root,segments){
 if(!segments.every(x=>typeof x==='string'&&x!=='.'&&x!=='..'&&!/[\\/\u0000]/.test(x)))throw Error('unsafe_report_path');
 const resolvedRoot=await ensureDirectory(root);if(!samePath(resolvedRoot,path.resolve(root)))throw Error('unsafe_report_path');
 const target=path.join(resolvedRoot,...segments),parent=path.dirname(target),relative=path.relative(resolvedRoot,target);
 if(relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('unsafe_report_path');
 const actualParent=await ensureDirectory(parent);if(!samePath(actualParent,parent))throw Error('unsafe_report_path');
 try{const s=await fs.lstat(target);if(s.isSymbolicLink()||!s.isFile())throw Error('unsafe_report_path');}catch(e){if(e.code!=='ENOENT')throw e;}
 return target;
}
async function atomicWrite(root,segments,body,current){
 if(!await current())throw Error('stale_session');const target=await checkedFile(root,segments),temporary=target+'.'+randomUUID()+'.tmp';let written=false;
 try{await fs.writeFile(temporary,body,{flag:'wx',mode:0o600});written=true;if(!await current())throw Error('stale_session');await checkedFile(root,segments);await fs.rename(temporary,target);written=false;}
 finally{if(written)await fs.unlink(temporary).catch(()=>{});}
}
async function readHistory(root,segments){
 // Legacy writers checked compact size but persisted indented JSON. Accept a
 // bounded legacy chunk so the next successful cycle can preserve and split it.
 const target=await checkedFile(root,segments);try{const s=await fs.stat(target);if(s.size>16000000)throw Error('report_too_large');const v=JSON.parse(await fs.readFile(target,'utf8'));return v?.schemaVersion===1&&Array.isArray(v.events)&&v.events.length<=1000?v:null;}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
const historyBody=value=>JSON.stringify(value,null,2)+'\n';
function historyChunks(history){
 const result=[];let chunk={...history,events:[]};
 for(const event of history.events){
  const next={...chunk,events:[...chunk.events,event]};
  if(Buffer.byteLength(historyBody(next))>3000000){
   if(!chunk.events.length)throw Error('report_event_too_large');
   result.push(chunk);chunk={...history,events:[event]};
   if(Buffer.byteLength(historyBody(chunk))>3000000)throw Error('report_event_too_large');
  }else chunk=next;
 }
 if(chunk.events.length)result.push(chunk);return result;
}
function markdown(report){
 const rank=report.rankCollection,rankSection=rank?.status==='gap_snapshot'?`업체별 순위 수집 공백 진단\n\n수집 회차 종료: ${localTime(rank.cycleFinishedAtMs)}\n\n${rank.issues.length?'| 사유 | 코드 | 건수 |\n|---|---|---:|\n'+rank.issues.map(x=>`| ${rankReasonLabels[x.code]??'수집 공백 확인 필요'} | ${x.code} | ${x.count} |`).join('\n'):'이 업체에 해당하는 공백 코드 없음'}\n\n해당 업체의 공백 코드만 기록합니다. 공백 없음은 수집·노출 성공이나 전체 대상 확인을 의미하지 않습니다.\n\n`:'업체별 순위 수집 공백 진단: 미확인\n\n';
 const exposureRows=(report.exposureObservations??[]).map(r=>`| ${line(r.groupId)} | ${line(r.keyword)} | ${r.firstObservedAtMs===null?'관측 대기':localTime(r.firstObservedAtMs)} | ${r.elapsedMs===null?'미확인':(r.elapsedMs/1000).toLocaleString('ko-KR')+'초'} |`);
 const scheduleLabels={initializing:'광고 시작 상태 확인 중',bootstrap_stopped:'광고 ON 준비',running:'일정 관리 중',stop_sending:'입찰 중지 확인 중',stopped:'입찰 중지 확인',off_sending:'광고 OFF 확인 중',off_confirmed:'광고 OFF 적용 확인',on_sending:'광고 ON 확인 중',on_confirmed:'광고 ON 적용 확인',resume_sending:'입찰 재개 확인 중',disarmed:'일정 해제',hold:'확인 필요'};
 const scheduleSection=report.advertisingSchedulesStatus==='snapshot'?`광고 일정 제어\n\n${report.advertisingSchedules.length?'| 그룹 | 상품 | 저장 설정 버전 | 제어 단계 | 사유 |\n|---|---|---:|---|---|\n'+report.advertisingSchedules.map(r=>`| ${line(r.groupId)} | ${line(r.productId)} | ${r.profileRevision} | ${scheduleLabels[r.phase]} | ${line(r.reason??'없음')} |`).join('\n'):'등록된 일정 제어 없음'}\n\n제어 단계는 저장된 일정 처리 상태이며 현재 실제 광고 스위치나 노출 상태와 동일하지 않습니다.\n\n`:'광고 일정 제어: 미확인\n\n일정 상태 조회와 별도로 기존 운영 보고·노출 기록을 저장합니다.\n\n';
 const rows=report.products.map(p=>`| ${line(p.groupName)} | ${line(p.name)} | ${p.execution===null?'확인 필요':p.execution.running?'실행 중':'중지'} | ${money(p.currentBid)} | ${money(p.execution?.spendWon??null)} |`);
 return `# ${line(report.companyName)} 운영 보고서\n\n관측 시각: ${localTime(report.observedAtMs)}\n\n규칙 기반 감독 결과입니다. ON AIR는 캠페인·그룹·소재의 집행 가능 상태이며 실제 노출과 구분합니다. 실제 최초 노출 시각은 확정하지 않으며, 대표 키워드 광고 소재의 첫 관측을 따로 기록합니다.\n\n저장 설정 ${report.profiles.length}개 · 조회 상품 ${report.products.length}개 · 확인 필요 ${report.alerts.length}건\n\n| 그룹 | 상품 | 자동입찰 | 입찰가 | 당일 보고 광고비 |\n|---|---|---|---:|---:|\n${rows.join('\n')}\n\n${report.alerts.map(a=>`- ${alertLabels[a.code]||'확인 필요'}${a.productId?' · '+line(a.productId):''}`).join('\n')||'확인된 이상 항목 없음'}\n\n${rankSection}${scheduleSection}${exposureRows.length?'자동입찰 ON 확인 후 첫 광고 노출 관측 기록\n\n| 그룹 | 대표 키워드 | 첫 관측 시각 | ON 확인 후 경과 |\n|---|---|---|---:|\n'+exposureRows.join('\n')+'\n\n실제 광고 활성화·최초 노출 시각과 다르며, 수집 간격과 조회 지연을 포함합니다.\n\n':''}금액과 상태는 조회 시점의 자료이며 공급자 집계 지연이 있을 수 있습니다.\n`;
}

// Publish immutable per-operation files before adding them to the handoff index.
// Daily supervision files remain mutable and must never be the attachment.
function endedOperations(report,previous,sinceMs=0){
 const result=[],at=report.observedAtMs,date=localDate(at),minute=new Date(at+32400000).getUTCHours()*60+new Date(at+32400000).getUTCMinutes();
 for(const p of report.profiles){
  const product=report.products.find(x=>x.productId===p.productId),s=p.schedule;
  if(s.mode!=='dated'||date<s.endDate||s.endDate<localDate(sinceMs))continue;
  const windows=p.settings.windows.filter(w=>w.day===new Date(at+32400000).getUTCDay());
  if(date===s.endDate&&(!windows.length||minute<Math.max(...windows.map(w=>w.endMinute))))continue;
  if(s.endAction==='stop_ad'?product?.advertising?.state!=='OFF_AIR':product?.execution?.running!==false)continue;
  result.push({id:hash(['dated',p.id,p.revision,s.endDate]),kind:'schedule_ended',profile:p.id,revision:p.revision,productId:p.productId,period:s,eventAtMs:at});
 }
 for(const r of report.exposureObservations??[]){
  if(!['stopped','group_off_confirmed'].includes(r.episodeState)||!stamp(r.endedAtMs)||r.endedAtMs>at||r.endedAtMs<sinceMs)continue;
  if(result.some(x=>x.kind==='schedule_ended'&&x.productId===r.productId&&localDate(r.endedAtMs)>=x.period.endDate))continue;
  result.push({id:hash(['episode',r.episodeId]),kind:'operation_stopped',profile:r.profileId,revision:r.profileRevision,productId:r.productId,operationId:r.episodeId,eventAtMs:r.endedAtMs});
 }
 for(const p of report.products){
  if(p.execution?.running!==false||p.execution.inFlight!==false||!previous?.products?.some(x=>x.productId===p.productId&&x.execution?.running===true))continue;
  // An episode supplies the stable identity when available; otherwise use the
  // persisted transition, not the polling time on subsequent observations.
  if(result.some(x=>x.productId===p.productId))continue;
  result.push({id:hash(['transition',p.productId,previous.observedAtMs]),kind:'operation_stopped',productId:p.productId,eventAtMs:at});
 }
 return result;
}
async function archiveOperations(root,base,report,previous,current){
 const indexPath=[...base,'보고서','인계목록.json'];
 const index=await readHistory(root,indexPath)??{schemaVersion:1,actorId:report.actorId,connectionId:report.connectionId,events:[]};
 if(index.actorId!==report.actorId||index.connectionId!==report.connectionId)throw Error('archive_scope_mismatch');
 index.startedAtMs??=Math.min(report.observedAtMs,...index.events.map(x=>x.generatedAtMs).filter(stamp));
 if(!stamp(index.startedAtMs)||index.startedAtMs>report.observedAtMs)throw Error('archive_clock_invalid');
 for(const end of endedOperations(report,previous,index.startedAtMs)){
  if(index.events.some(x=>x.id===end.id))continue;
  if(index.events.length>=1000)throw Error('archive_index_full');
  const month=localDate(end.eventAtMs).slice(0,7),parts=['보고서',month,end.id];
  const body=`# 종료 시점 운영 기록\n\n종류: ${end.kind==='schedule_ended'?'설정한 운영 기간 종료':'운영 중지 관측'}\n\n기록 ID: ${end.id}\n\n종료 관측: ${localTime(end.eventAtMs)}\n\n기간 전체 성과 확정 보고서가 아닙니다.\n\n`+markdown(report);
  const entry={...end,month,generatedAtMs:report.observedAtMs,sha256:createHash('sha256').update(body).digest('hex'),status:'saved',handoff:'rui_to_sera',coverage:'unverified'};
  await atomicWrite(root,[...base,...parts,'운영보고서.json'],JSON.stringify({...report,operation:end},null,2)+'\n',current);
  await atomicWrite(root,[...base,...parts,'운영보고서.md'],body,current);
  index.events.push(entry);
 }
 await atomicWrite(root,indexPath,JSON.stringify(index,null,2)+'\n',current);
}

/** Foreground read-only supervisor. It never starts ads, increases budgets or
 * claims LLM reasoning. Dependency callbacks remain main-process only. */
function createOperationsSupervisor({enabled=false,getSession,subscribeSession,listAccounts,readProfiles,readPortfolio,readExposureRecords,restoreExposureRecords,readRankCollectionStatus,readWebChecks=()=>[],readWebMonitoring=()=>({enabled:false}),readAdvertisingSchedules=()=>[],cloudStorage,reportRoot,now=Date.now,timers={},notify,intervalMs=60000}={}){
 const off=Object.freeze({start:()=>false,stop:()=>{},runNow:async()=>({state:'disabled'}),status:()=>({state:'disabled',mode:'rule_based_supervision',busy:false,diagnostics:[]})});if(enabled!==true)return off;
 const setTimer=timers.setTimer??setTimeout,clearTimer=timers.clearTimer??clearTimeout;
 const occurrenceJournal=createScheduleOccurrenceJournal({root:reportRoot,now});
 async function advertisingSchedulesFor(actorId,connectionId){
  let timeout;const unknown=()=>({advertisingSchedulesStatus:'unverified',advertisingSchedules:[]});
  try{
   if(typeof readAdvertisingSchedules!=='function')return unknown();
   const raw=await Promise.race([Promise.resolve().then(()=>readAdvertisingSchedules()),new Promise(resolve=>{timeout=setTimer(()=>resolve(null),1000);})]);
   if(!Array.isArray(raw)||raw.length>1000)return unknown();const rows=[],at=now();
   for(const r of raw){if(r?.actorId!==actorId||r?.scope?.connectionId!==connectionId)continue;if(!validAdvertisingScheduleRecord(r)||r.updatedAtMs>at)return unknown();rows.push({campaignId:r.scope.campaignId,groupId:r.scope.groupId,productId:r.scope.productId,profileId:r.profileId,profileRevision:r.profileRevision,phase:r.phase,reason:r.reason,updatedAtMs:r.updatedAtMs,lastBoundaryAtMs:r.lastBoundaryAtMs});}
   rows.sort((a,b)=>[a.campaignId,a.groupId,a.productId,a.profileId].join(':').localeCompare([b.campaignId,b.groupId,b.productId,b.profileId].join(':')));
   return {advertisingSchedulesStatus:'snapshot',advertisingSchedules:rows};
  }catch{return unknown();}finally{if(timeout!==undefined)clearTimer(timeout);}
 }
 async function rankCollectionFor(connectionId,observedAtMs){
  const unknown=()=>({scope:'connection_gaps_only',status:'unverified',cycleFinishedAtMs:null,issues:[]});let timeout;
  try{
   if(typeof readRankCollectionStatus!=='function')return unknown();
   const raw=await Promise.race([Promise.resolve().then(()=>readRankCollectionStatus()),new Promise(resolve=>{timeout=setTimer(()=>resolve(null),1000);})]);
   if(!raw||!['ready','attention','collecting'].includes(raw.state)||!stamp(raw.lastRunAtMs)||raw.lastRunAtMs>observedAtMs||observedAtMs-raw.lastRunAtMs>120000||!Array.isArray(raw.gaps)||raw.gaps.length>2000)return unknown();
   const counts=new Map();for(const gap of raw.gaps){if(!gap||typeof gap!=='object'||Array.isArray(gap)||(gap.connectionId!==null&&!uuid(gap.connectionId))||typeof gap.reason!=='string')return unknown();if(gap.connectionId!==connectionId)continue;const reason=sanitizeRankCollectionReason(gap.reason);counts.set(reason,(counts.get(reason)??0)+1);}
   return {scope:'connection_gaps_only',status:'gap_snapshot',cycleFinishedAtMs:raw.lastRunAtMs,issues:[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([code,count])=>({code,count}))};
  }catch{return unknown();}finally{if(timeout!==undefined)clearTimer(timeout);}
 }
 if(![getSession,subscribeSession,listAccounts,readProfiles,readPortfolio,now,setTimer,clearTimer].every(x=>typeof x==='function')||notify!==undefined&&typeof notify!=='function'||typeof reportRoot!=='string'||!path.isAbsolute(reportRoot)||path.resolve(reportRoot)===path.parse(path.resolve(reportRoot)).root||intervalMs<60000||intervalMs>3600000||!Number.isSafeInteger(intervalMs))throw Error('invalid_configuration');
 let active=false,busy=false,epoch=0,timer=null,unsubscribe=null,cursor=0,state='stopped',lastRunAtMs=null,lastClock=-1,accountCount=0,persistenceState='idle';let alerts=new Map(),diagnostics=[];
 // Keep only local enum diagnostics. Upstream error messages, response bodies,
 // URLs and credentials are never copied into status or written as logs.
 const errors=new WeakMap(),failure=reason=>{const e=Error('supervision_unavailable');errors.set(e,reason);return e;};
 const diagnose=(stage,error,connectionId=null)=>{const reason=errors.get(error)??stageReasons[stage]??'unavailable';if(!supervisorDiagnosticStages.includes(stage)||!supervisorDiagnosticReasons.includes(reason))return;const observedAtMs=lastClock>=0?lastClock:0;diagnostics=diagnostics.filter(x=>x.stage!==stage||x.connectionId!==connectionId);diagnostics.push(Object.freeze({stage,reason,connectionId:uuid(connectionId)?connectionId:null,observedAtMs}));diagnostics=diagnostics.slice(-6);};
 const clock=()=>{const t=now();if(!stamp(t)||t<lastClock)throw Error('clock_unavailable');lastClock=t;return t;};
 const clear=()=>{if(timer!==null){clearTimer(timer);timer=null;}};
 const arm=delay=>{if(active&&!busy){const ticket=epoch;timer=setTimer(()=>{timer=null;if(active&&ticket===epoch)void runNow();},delay);timer?.unref?.();}};
 const changed=()=>{epoch++;cursor=0;alerts.clear();diagnostics=[];clear();state='waiting';if(!busy)arm(0);};
 const bound=(value,s,connectionId)=>value?.status==='ready'&&value.actorId===s.actorId&&value.sessionId===s.sessionId&&(connectionId===undefined||value.connectionId===connectionId);
 const exposureQueue=new Map();
 const exposureHistoryCache=new Map();
 async function readExposureHistory({session,connectionId}={}){
  if(!uuid(connectionId)||!validSession(session,clock()))return [];
  const expected=identity(session),current=async()=>{const s=await getSession();return validSession(s,clock())&&identity(s)===expected;};if(!await current())return [];
  const cacheKey=[session.actorId,session.sessionId,connectionId].join(':');if(exposureHistoryCache.has(cacheKey))return exposureHistoryCache.get(cacheKey).map(x=>({...x}));
  const base=[session.actorId,'업체-'+connectionId,'실행기록','노출관측'],probe=await checkedFile(reportRoot,[...base,'.read-check']);
  const entries=await fs.readdir(path.dirname(probe),{withFileTypes:true}),names=entries.filter(x=>/^\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.json$/i.test(x.name));if(names.length>100000)throw Error('exposure_history_too_large');
  const records=[];for(const entry of names.sort((a,b)=>a.name.localeCompare(b.name)).slice(-500)){
   if(!await current())return [];if(!entry.isFile()||entry.isSymbolicLink())throw Error('unsafe_report_path');const filename=await checkedFile(reportRoot,[...base,entry.name]),info=await fs.stat(filename);if(info.size>16384)throw Error('invalid_exposure_history');
   const record=safeExposure(JSON.parse(await fs.readFile(filename,'utf8')),session.actorId,connectionId);if(!record||entry.name!==localDate(record.automationOnConfirmedAtMs)+'-'+record.episodeId+'.json')throw Error('invalid_exposure_history');records.push(record);
  }
  if(!await current())return [];exposureHistoryCache.set(cacheKey,records);return records.map(x=>({...x}));
 }
 function persistExposure({connectionId,episodeId}={}){
  if(!uuid(connectionId)||!uuid(episodeId)||typeof readExposureRecords!=='function')return Promise.resolve(false);
  const submitted=getSession(),submittedKey=submitted&&validSession(submitted,clock())?identity(submitted):null;if(!submittedKey)return Promise.resolve(false);
  const job=(exposureQueue.get(connectionId)??Promise.resolve()).catch(()=>{}).then(async()=>{
   const current=async()=>{const s=await getSession();return validSession(s,clock())&&identity(s)===submittedKey;};if(!await current())return false;
   const rows=readExposureRecords({actorId:submitted.actorId,connectionId});if(!Array.isArray(rows)||rows.length>100000)return false;
   const record=safeExposure(rows.find(x=>x.episodeId===episodeId),submitted.actorId,connectionId);if(!record)return false;
   await atomicWrite(reportRoot,[submitted.actorId,'업체-'+connectionId,'실행기록','노출관측',localDate(record.automationOnConfirmedAtMs)+'-'+episodeId+'.json'],JSON.stringify(record,null,2)+'\n',current);if(cloudStorage&&!await cloudStorage.sync({session:submitted,connectionId,documents:[{key:'실행기록/노출관측/'+localDate(record.automationOnConfirmedAtMs)+'-'+episodeId+'.json',content:JSON.stringify(record)}]}))throw Error('cloud_save_failed');return true;
  }).catch(()=>false);exposureQueue.set(connectionId,job);void job.then(saved=>{try{const s=getSession();if(s&&identity(s)===submittedKey){persistenceState=saved?'saved':'failed';if(!saved){state='attention';diagnose('exposure_write',null,connectionId);}else diagnostics=diagnostics.filter(x=>x.stage!=='exposure_write'||x.connectionId!==connectionId);}}catch{}finally{if(exposureQueue.get(connectionId)===job)exposureQueue.delete(connectionId);}});return job;
 }
 async function runNow(){
  if(!active||busy)return {state:active?'busy':'stopped'};clear();busy=true;const ticket=epoch;let processed=0,failed=0,stage='accounts',diagnosticConnection=null,diagnosticIdentity=null;diagnostics=diagnostics.filter(x=>x.stage==='exposure_write'&&persistenceState==='failed');
  try{
   const startedAt=clock(),before=await getSession();if(!validSession(before,startedAt)){state='waiting_auth';return {state};}
   const session={actorId:before.actorId,sessionId:before.sessionId,token:before.token,expiresAtMs:before.expiresAtMs},key=identity(session);
   diagnosticIdentity=key;
   const current=async()=>{if(!active||ticket!==epoch)return false;const latest=await getSession();return validSession(latest,clock())&&identity(latest)===key;};
   const bounded=async fn=>{let deadline;try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{deadline=setTimer(()=>{if(ticket===epoch){epoch++;reject(failure('observation_timeout'));}else reject(failure('context_changed'));},45000);})]);}finally{clearTimer(deadline);}};
   const accounts=await bounded(listAccounts);if(!await current()||!bound(accounts,session)||!Array.isArray(accounts.items)||accounts.items.length>100||accounts.items.some(x=>!uuid(x.scopeId))||new Set(accounts.items.map(x=>x.scopeId)).size!==accounts.items.length)throw Error('accounts_unavailable');
   accountCount=accounts.items.length;state='observing';
   // Folder registration covers every authorized advertiser, independently of
   // the bounded five-account portfolio collection batch.
   stage='report_write';for(const account of accounts.items)await atomicWrite(reportRoot,[session.actorId,'업체-'+account.scopeId,'업체정보.json'],JSON.stringify({schemaVersion:1,actorId:session.actorId,connectionId:account.scopeId,name:text(account.name)},null,2)+'\n',current);
   const ordered=accounts.items.slice(cursor).concat(accounts.items.slice(0,cursor)).slice(0,5);
   for(const account of ordered){
    if(!await current())throw Error('stale_session');
    processed++;diagnosticConnection=account.scopeId;try{
    stage='profiles';const scope={connectionId:account.scopeId},profiles=await bounded(()=>readProfiles(scope));if(!await current()||!bound(profiles,session,account.scopeId)||!Array.isArray(profiles.items)||profiles.items.length>500)throw failure('profiles_unavailable');
    stage='portfolio';const portfolio=await bounded(()=>readPortfolio(scope));if(!await current())throw failure('context_changed');if(!bound(portfolio,session,account.scopeId)){throw failure(portfolio?.status==='unavailable'&&portfolio.reason==='timeout'?'portfolio_timeout':'portfolio_unavailable');}if(!Array.isArray(portfolio.items)||portfolio.items.length>1000||!Array.isArray(portfolio.unavailableProducts)||portfolio.unavailableProducts.some(x=>!id(x,'nad')))throw failure('response_invalid');
    const observedAtMs=clock();stage='profiles_validation';const safeProfiles=profiles.items.map(profile);if(new Set(safeProfiles.map(x=>x.id)).size!==safeProfiles.length)throw failure('response_invalid');stage='portfolio_validation';const products=portfolio.items.map(product),next=[];
    if(new Set(products.map(x=>x.productId)).size!==products.length)throw failure('response_invalid');
    await occurrenceJournal.observeBidOnly({actorId:session.actorId,connectionId:account.scopeId,profiles:safeProfiles,products,observedAtMs});
    const unavailable=new Set(portfolio.unavailableProducts);
    for(const p of products){if(unavailable.has(p.productId)||p.execution===null)next.push({code:'status_unavailable',productId:p.productId});else if(p.execution.stopReason==='daily_budget_reached'||p.execution.blockReason==='daily_budget_reached')next.push({code:'daily_budget_reached',productId:p.productId});else if(['unconfirmed','paused','external_change','write_result_unknown'].includes(p.execution.blockReason)||['unconfirmed','write_result_unknown'].includes(p.execution.stopReason))next.push({code:'execution_attention',productId:p.productId});}
    stage='exposure_history';if(typeof restoreExposureRecords==='function'){const history=await readExposureHistory({session,connectionId:account.scopeId});if(!await current())throw failure('context_changed');if(restoreExposureRecords({session,connectionId:account.scopeId,records:history})?.ok!==true)throw failure('exposure_history_unavailable');}
    const exposureInput=typeof readExposureRecords==='function'?readExposureRecords({actorId:session.actorId,connectionId:account.scopeId}):[];
    const exposureObservations=Array.isArray(exposureInput)?exposureInput.slice(-2000).map(x=>safeExposure(x,session.actorId,account.scopeId)).filter(Boolean):[];
    const rankCollection=await rankCollectionFor(account.scopeId,observedAtMs);if(!await current())throw failure('context_changed');
    const scheduleState=await advertisingSchedulesFor(session.actorId,account.scopeId);if(!await current())throw failure('context_changed');
    const webChecks=readWebChecks({actorId:session.actorId,sessionId:session.sessionId,connectionId:account.scopeId});
    const report={processId:process.pid,webChecks,webMonitoring:readWebMonitoring({connectionId:account.scopeId}),schemaVersion:1,mode:'rule_based_supervision',actorId:session.actorId,connectionId:account.scopeId,companyName:text(account.name),observedAtMs,coverage:'unverified',profiles:safeProfiles,products,alerts:next,firstExposureObservedAtMs:null,exposureObservations,rankCollection,...scheduleState};
    const base=[session.actorId,'업체-'+account.scopeId],date=localDate(observedAtMs),historyPath=[...base,'실행기록',date+'.json'];
    stage='report_history';if(!await current())throw failure('context_changed');const prior=await readHistory(reportRoot,historyPath);if(prior&&(prior.actorId!==session.actorId||prior.connectionId!==account.scopeId))throw Error('history_scope_mismatch');
    const meaningfulProducts=products.map(p=>({...p,advertising:p.advertising?{...p.advertising,observedAtMs:undefined}:null,execution:p.execution?{...p.execution,observedAtMs:undefined}:null}));
    const snapshot={profiles:safeProfiles,products:meaningfulProducts,alerts:next,rankCollection:{status:rankCollection.status,issues:rankCollection.issues},advertisingSchedulesStatus:scheduleState.advertisingSchedulesStatus,advertisingSchedules:scheduleState.advertisingSchedules.map(({updatedAtMs,...r})=>r)},digest=hash(snapshot),history=prior??{schemaVersion:1,actorId:session.actorId,connectionId:account.scopeId,events:[]};
    const previousSnapshot=history.events.at(-1);
    // Commit archives before advancing the history cursor, so failed saves are retried.
    stage='report_write';await archiveOperations(reportRoot,base,report,previousSnapshot,current);
    if(history.events.at(-1)?.digest!==digest)history.events.push({observedAtMs,digest,products,alerts:next,selectedProfiles:safeProfiles.filter(x=>x.selected).map(x=>({id:x.id,revision:x.revision})),rankCollection,...scheduleState});
    // Roll full chunks into immutable daily segments instead of silently
    // discarding the oldest observations when a busy company reaches the cap.
    let archives=[];if(history.events.length>1000||Buffer.byteLength(historyBody(history))>3000000){archives=historyChunks({...history,events:history.events.slice(0,-1)});history.events=history.events.slice(-1);}
    if(Buffer.byteLength(historyBody(history))>3000000)throw Error('report_event_too_large');
    const cloudDocuments=[];
    const write=async(parts,value)=>{await atomicWrite(reportRoot,[...base,...parts],typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',current);
     if(!cloudStorage)return;
     // Historical PC records are not imported. Only observations made after
     // this cloud session began are included in shared reports/history.
     let shared=value;
     if(parts[0]==='실행기록'&&typeof value==='object')shared={...value,events:value.events.filter(e=>e.observedAtMs>=cloudStorage.startedAtMs)};
     if(parts[0]==='보고서'){const fresh={...report,exposureObservations:report.exposureObservations.filter(e=>e.automationOnConfirmedAtMs>=cloudStorage.startedAtMs)};shared=parts[1].endsWith('.md')?markdown(fresh):fresh;}
     if(shared.events?.length===0)return;
     cloudDocuments.push({key:parts.join('/'),content:typeof shared==='string'?shared:JSON.stringify(shared)});
    };
    stage='report_write';await write(['업체정보.json'],{schemaVersion:1,actorId:session.actorId,connectionId:account.scopeId,name:report.companyName});
    await write(['설정','저장설정.json'],{schemaVersion:1,observedAtMs,items:safeProfiles});
    await write(['운영일정','시간표.json'],{schemaVersion:1,timezone:'Asia/Seoul',observedAtMs,items:safeProfiles.map(x=>({id:x.id,groupId:x.groupId,productId:x.productId,name:x.name,selected:x.selected,schedule:x.schedule,windows:x.settings.windows}))});
    // A retry after a later write failure reuses the same segment identity.
    for(const archive of archives)await write(['실행기록',date+'-'+hash(archive)+'.json'],archive);
    await write(['실행기록',date+'.json'],history);await write(['보고서',date+'.json'],report);await write(['보고서',date+'.md'],markdown(report));
    if(cloudStorage&&!await bounded(()=>cloudStorage.sync({session,connectionId:account.scopeId,documents:cloudDocuments})))throw Error('cloud_save_failed');
    if(!await current())throw Error('stale_session');
    const previous=alerts.get(account.scopeId)??new Map(),latest=new Map(next.map(x=>[x.code+':'+x.productId,x]));
    for(const [k,a] of latest)if(!previous.has(k))try{notify?.({type:'alert',connectionId:account.scopeId,...a,observedAtMs});}catch{}
    for(const [k,a] of previous)if(!latest.has(k))try{notify?.({type:'resolved',connectionId:account.scopeId,...a,observedAtMs});}catch{}
    alerts.set(account.scopeId,latest);
    }catch(error){if(!await current())throw errors.has(error)?error:failure('context_changed');failed++;diagnose(stage,error,account.scopeId);const previous=alerts.get(account.scopeId)??new Map();if(!previous.has('status_unavailable:account'))try{notify?.({type:'alert',connectionId:account.scopeId,code:'status_unavailable',observedAtMs:clock()});}catch{}previous.set('status_unavailable:account',{code:'status_unavailable'});alerts.set(account.scopeId,previous);}
   }
   cursor=accounts.items.length?(cursor+processed)%accounts.items.length:0;lastRunAtMs=clock();state=failed?'attention':'ready';return {state,processed};
  }catch(error){const timeout=errors.get(error)==='observation_timeout';let sameIdentity=false;try{const s=await getSession();sameIdentity=validSession(s,clock())&&identity(s)===diagnosticIdentity;}catch{}if(active&&sameIdentity&&(ticket===epoch||timeout))diagnose(stage,error,diagnosticConnection);state=active&&sameIdentity&&(ticket===epoch||timeout)?'attention':'waiting';return {state,processed};}
  finally{busy=false;if(active)arm(intervalMs);}
 }
 function start(){if(active)return true;active=true;state='waiting';try{unsubscribe=subscribeSession(changed);if(typeof unsubscribe!=='function')throw Error('invalid_subscription');arm(0);return true;}catch{active=false;state='attention';return false;}}
 function stop(){active=false;epoch++;clear();try{unsubscribe?.();}catch{}unsubscribe=null;alerts.clear();diagnostics=[];state='stopped';}
 async function persistWebObservation(row){
  const session=await getSession(),at=clock();
  if(!validSession(session,at)||row.actorId!==session.actorId||!uuid(row.connectionId)||!id(row.productId,'nad')||!id(row.groupId,'grp')||!/^([a-f0-9]{64})$/.test(row.runId)||!stamp(row.firstWebObservedAtMs)||row.firstWebObservedAtMs>at||at-row.firstWebObservedAtMs>120000)return false;
  const submitted=identity(session),current=async()=>{const latest=await getSession();return active&&validSession(latest,clock())&&identity(latest)===submitted;};
  const value={schemaVersion:1,...row,sessionId:session.sessionId,source:'native_main_keyword_web_monitor'};
  await atomicWrite(reportRoot,[session.actorId,'업체-'+row.connectionId,'실행기록','웹노출',localDate(row.firstWebObservedAtMs),row.runId+'.json'],JSON.stringify(value,null,2)+'\n',current);return true;
 }
 return Object.freeze({start,stop,runNow,persistExposure,persistWebObservation,readExposureHistory,status:()=>({state,mode:'rule_based_supervision',busy,lastRunAtMs,accountCount,persistenceState,cloud:cloudStorage?.status(),diagnostics:diagnostics.map(x=>({...x}))})});
}
module.exports={createOperationsSupervisor,supervisorDiagnosticStages,supervisorDiagnosticReasons};
