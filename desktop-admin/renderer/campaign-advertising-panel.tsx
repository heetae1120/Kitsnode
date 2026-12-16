import {useEffect,useRef,useState} from 'react';
export type CampaignAdvertisingApi={request:(input:Record<string,unknown>)=>Promise<unknown>};
type Identity={actorId:string;sessionId:string};
type Scope={connectionId:string;campaignId:string};
type Snapshot={context:string;campaignEnabled:boolean;campaignStatus:string|null;automationRunning:boolean;inFlight:boolean;writeEnabled:boolean;fetchedAtMs:number;groupCount:number;enabledGroupCount:number;enabledGroups:{groupId:string;name:string|null}[]};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function snapshotOf(value:unknown,identity:Identity,scope:Scope,context:string):Snapshot|null{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||Object.entries(scope).some(([k,v])=>value[k]!==v)||!['campaignEnabled','automationRunning','inFlight','writeEnabled'].every(k=>typeof value[k]==='boolean')||!(value.campaignStatus===null||typeof value.campaignStatus==='string')||!Number.isSafeInteger(value.fetchedAtMs)||!Number.isSafeInteger(value.groupCount)||Number(value.groupCount)<0||!Number.isSafeInteger(value.enabledGroupCount)||Number(value.enabledGroupCount)<0||Number(value.enabledGroupCount)>Number(value.groupCount)||!Array.isArray(value.enabledGroups)||value.enabledGroups.length!==value.enabledGroupCount||!value.enabledGroups.every(g=>object(g)&&typeof g.groupId==='string'&&(g.name===null||typeof g.name==='string')))return null;
 return {context,campaignEnabled:value.campaignEnabled as boolean,campaignStatus:value.campaignStatus as string|null,automationRunning:value.automationRunning as boolean,inFlight:value.inFlight as boolean,writeEnabled:value.writeEnabled as boolean,fetchedAtMs:Number(value.fetchedAtMs),groupCount:Number(value.groupCount),enabledGroupCount:Number(value.enabledGroupCount),enabledGroups:value.enabledGroups.map(g=>({groupId:g.groupId as string,name:g.name as string|null}))};
}
const errors:Record<string,string>={automation_stop_required:'이 캠페인의 자동입찰을 먼저 중지하고 처리 중인 입찰 변경이 끝난 뒤 다시 확인해 주세요.',writes_disabled:'캠페인 광고 상태 조회 모드입니다.',version_conflict:'캠페인이나 그룹 상태가 바뀌었습니다. 상태를 새로고침하고 다시 검토해 주세요.',campaign_switch_unresolved:'이전 캠페인 변경 결과를 먼저 확인해야 합니다. 자동 재전송하지 않습니다.'};
export function CampaignAdvertisingPanel({api,identity,connectionId,campaignId,campaignName,simple=false,onChanged,advertisingState}:{advertisingState?:'ON_AIR'|'OFF_AIR'|'CHECK_REQUIRED';simple?:boolean;onChanged?:()=>void;api?:CampaignAdvertisingApi;identity:Identity;campaignName?:string}&Scope){
 const scope={connectionId,campaignId},context=[identity.actorId,identity.sessionId,connectionId,campaignId].join(':');
 const [stored,setStored]=useState<Snapshot|null>(null),[review,setReview]=useState<boolean|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const version=useRef(0),pending=useRef<number|null>(null),live=useRef(true),latest=useRef(context);latest.current=context;
 const snapshot=stored?.context===context?stored:null,current=(ticket:number)=>live.current&&version.current===ticket&&latest.current===context;
 async function read(desired:boolean|null=null,background=false){
  if(!api||pending.current!==null)return;const ticket=++version.current;pending.current=ticket;if(!background){setBusy(true);setReview(null);setMessage('');}
  try{const value=await api.request({action:'read',...scope});if(!current(ticket))return;const next=snapshotOf(value,identity,scope,context);if(!next){setStored(null);setMessage(object(value)&&typeof value.reason==='string'&&errors[value.reason]?errors[value.reason]:'캠페인 광고 상태를 확인하지 못했습니다. 다시 확인해 주세요.');return;}setStored(next);
   if(desired!==null){if(!next.writeEnabled)setMessage(errors.writes_disabled);else if(desired&&(next.automationRunning||next.inFlight))setMessage(errors.automation_stop_required);else if(desired&&next.campaignEnabled===desired)setMessage(`이미 캠페인 광고가 ${desired?'ON':'OFF'} 상태입니다.`);else setReview(desired);}
  }catch{if(current(ticket)){setStored(null);setMessage('캠페인 광고 상태를 확인하지 못했습니다. 다시 확인해 주세요.');}}
  finally{if(pending.current===ticket)pending.current=null;if(current(ticket)&&!background)setBusy(false);}
 }
 useEffect(()=>{live.current=true;version.current++;pending.current=null;setStored(null);setReview(null);setBusy(false);setMessage('');void read();return()=>{live.current=false;version.current++;pending.current=null;};},[api,identity.actorId,identity.sessionId,connectionId,campaignId]);
 async function apply(){
  if(!api||review===null||!snapshot?.writeEnabled||review&&(snapshot.automationRunning||snapshot.inFlight)||pending.current!==null)return;const desired=review,ticket=++version.current;pending.current=ticket;setBusy(true);setMessage('');
  try{const value=await api.request({action:'update',...scope,operationId:crypto.randomUUID(),enabled:desired});if(!current(ticket))return;const next=snapshotOf(value,identity,scope,context);setStored(null);setReview(null);
   if(next&&object(value)&&value.applied===true&&next.campaignEnabled===desired){setStored(next);setMessage(desired?'캠페인 ON을 확인했습니다. 자동입찰 시작은 저장 설정의 시작을 눌러 주세요.':'광고 종료를 확인했습니다. 캠페인 OFF · 예약·자동입찰 중지 · 그룹·소재 설정 유지.');onChanged?.();}
   else setMessage(object(value)&&typeof value.reason==='string'&&errors[value.reason]?errors[value.reason]:'캠페인 변경 결과를 확인하지 못했습니다. 자동 재전송하지 않습니다. 상태를 새로고침해 주세요.');
  }catch{if(current(ticket)){setStored(null);setReview(null);setMessage('캠페인 변경 결과가 불확실합니다. 자동 재전송하지 않습니다. 상태를 새로고침해 주세요.');}}
  finally{if(pending.current===ticket)pending.current=null;if(current(ticket))setBusy(false);}
 }
 useEffect(()=>{if(!api||busy||review!==null)return;const timer=setInterval(()=>{if(document.visibilityState==='visible')void read(null,true);},60000);return()=>clearInterval(timer);},[api,context,busy,review]);
 if(!api)return null;const blocked=snapshot&&(snapshot.automationRunning||snapshot.inFlight);
 if(simple)return <section className="campaign-switch" aria-label="캠페인 광고 제어"><div className="campaign-switch-line"><strong>{!snapshot?'광고 상태 확인 필요':!snapshot.campaignEnabled?'광고 중지 · 캠페인 OFF':snapshot.campaignStatus!=='ELIGIBLE'?'광고 제한 · 캠페인 상태 확인':advertisingState==='ON_AIR'?'광고 집행 가능 · 캠페인 ON':advertisingState==='OFF_AIR'?'등록 상품 집행 중지 · 캠페인 ON':'광고 상태 확인 필요 · 캠페인 ON'}</strong><div><button type="button" disabled={busy||!snapshot?.writeEnabled||snapshot.campaignEnabled||!!blocked} onClick={()=>void read(true)}>캠페인 켜기</button><button type="button" disabled={busy||!snapshot?.writeEnabled} onClick={()=>void read(false)}>광고 종료</button></div></div>{review!==null&&<div role="group" aria-label="캠페인 광고 변경 확인"><p>{review?'캠페인을 켭니다. ON인 그룹·소재는 광고비가 발생할 수 있습니다.':'이 캠페인의 예약·자동입찰을 중지하고 캠페인만 끕니다. 그룹·소재 설정은 유지합니다.'}</p><button type="button" disabled={busy} onClick={()=>void apply()}>{review?'켜기 확인':'종료 확인'}</button><button type="button" disabled={busy} onClick={()=>setReview(null)}>취소</button></div>}<p role="status">{busy?'처리 중…':message}</p></section>;
 return <section className="campaign-advertising-panel" aria-label="캠페인 광고 ON/OFF">
  <div className="profile-heading"><h3>{campaignName?`${campaignName} · `:''}캠페인 광고</h3><button type="button" disabled={busy} onClick={()=>void read()}>캠페인 상태 새로고침</button></div>
  <p><strong className={`advertising-air-state ${snapshot?.campaignEnabled?'is-on':snapshot?'is-off':'is-unknown'}`}>● {snapshot?`캠페인 ${snapshot.campaignEnabled?'ON':'OFF'}`:'확인 필요'}</strong></p>
  <p className="scope-note">캠페인 전체의 실제 네이버 광고 스위치입니다. 자동입찰 ON/OFF와 별도입니다.</p>
  {snapshot&&<>
   <p>그룹 스위치 ON {snapshot.enabledGroupCount}개 / 전체 {snapshot.groupCount}개</p>
   {snapshot.enabledGroups.length>0&&<ul aria-label="현재 켜진 그룹">{snapshot.enabledGroups.map(g=><li key={g.groupId}>{g.name?.trim()||g.groupId}</li>)}</ul>}
   <p className="scope-note">마지막 확인 {new Date(snapshot.fetchedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>
   {blocked&&<p>{errors.automation_stop_required}</p>}{!snapshot.writeEnabled&&<p>{errors.writes_disabled}</p>}
   <button type="button" disabled={busy||!snapshot.writeEnabled||!!blocked&&!snapshot.campaignEnabled} onClick={()=>void read(!snapshot.campaignEnabled)}>{snapshot.campaignEnabled?'캠페인 광고 OFF로 변경':'캠페인 광고 ON으로 변경'}</button>
   {snapshot.campaignEnabled&&snapshot.campaignStatus!=='ELIGIBLE'&&<p>스위치가 켜져 있어도 캠페인 기간·예산 등의 조건으로 집행이 중지될 수 있습니다.</p>}
  </>}
  {review!==null&&snapshot&&<div role="group" aria-label="캠페인 광고 변경 확인">
   <p>{campaignName??'선택한 캠페인'}의 실제 광고 스위치를 <strong>{review?'ON':'OFF'}</strong>으로 변경합니다.</p>
   <p>{review?'현재 그룹 스위치가 켜진 그룹의 광고가 집행될 수 있고 광고비가 발생할 수 있습니다.':'이 캠페인에 속한 광고의 노출을 중지합니다. 반영에는 시간이 걸릴 수 있습니다.'}</p>
   <p>현재 ON 그룹 {snapshot.enabledGroupCount}개: {snapshot.enabledGroups.map(g=>g.name?.trim()||g.groupId).join(', ')||'없음'}</p>
   <p>OFF 상태 그룹 {snapshot.groupCount-snapshot.enabledGroupCount}개는 그대로 유지합니다.</p>
   <p>그룹 스위치·일 예산·집행 기간·저장한 요일과 시간은 변경하지 않습니다. 자동입찰은 따로 켜야 합니다.</p>
   <button type="button" disabled={busy} onClick={()=>void apply()}>{review?'캠페인 광고 ON 적용':'캠페인 광고 OFF 적용'}</button><button type="button" disabled={busy} onClick={()=>setReview(null)}>취소</button>
  </div>}
  <p role="status" aria-live="polite">{busy?'캠페인 상태 확인·처리 중…':message}</p>
 </section>;
}
