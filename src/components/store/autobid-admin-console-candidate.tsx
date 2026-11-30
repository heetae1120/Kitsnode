'use client';

import {useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {postMemberMock} from '@/lib/autobid-member-request-candidate.mjs';
import {validTimeWindows,type TimedBidWindow} from '@/lib/autobid-time-windows-candidate.mjs';
import {AutobidTimeWindowsCandidate} from './autobid-time-windows-candidate';
import {StoreButton,StoreCard,StoreBadge} from './store-ui';

// Mock-only interface. Browser visibility is never authorization.
const base='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1';
const timedEndpoint=`${base}/kitsnode-autobid-formal-timetable-candidate`;
const adminEndpoint=`${base}/kitsnode-autobid-formal-admin-candidate`;
type Draft={user:string;windows:TimedBidWindow[];revision:number;controlVersion:number;minBid:number;maxBid:number};
type Health={user:string;control:'enabled'|'stopped';status:'healthy'|'attention';reasons:string[]};
type Latest={tickMs:number;currentBid:number|null;proposedBid:number|null;blockers:string[]};
const reasonText:Record<string,string>={observation_unavailable:'스케줄러 상태를 확인하지 못했습니다.',missing_ticks:'예정된 실행을 확인하지 못했습니다.',unfinished_ticks:'완료되지 않은 작업이 있습니다.',execution_failures:'최근 작업에 실패가 있습니다.'};
const blockerText:Record<string,string>={rank_target_above_cap:'목표 순위 추정가가 설정 한도를 초과합니다.',rank_estimate_unavailable:'목표 순위 추정값을 확인하지 못했습니다.',source_unavailable:'광고 정보를 확인하지 못했습니다.',current_outside_bounds:'현재 입찰가가 설정 범위를 벗어났습니다.',target_inactive:'상품 소재가 운영 중이 아닙니다.',adgroup_inactive:'광고그룹이 운영 중이 아닙니다.',individual_bid_conversion_required:'개별 입찰가 설정 확인이 필요합니다.',atomic_update_unavailable:'실제 입찰 변경은 연결되어 있지 않습니다.',write_permission_unverified:'실제 입찰 변경 권한은 확인되지 않았습니다.',campaign_status_unverified:'캠페인 상태 확인이 필요합니다.',provider_strategy_unverified:'네이버 자동입찰 설정 확인이 필요합니다.'};

// Displayed only after the server has returned an authorized mock status.
// The server and database independently authenticate every control request.
export function MockControlButtons({control,busy,onChange}:{control:Health['control'];busy:boolean;onChange:(running:boolean)=>void}){
 return <><StoreButton disabled={busy||control==='stopped'} onClick={()=>onChange(false)}>모의 작업 전체 중지</StoreButton><StoreButton className="store-button--secondary" disabled={busy||control==='enabled'} onClick={()=>onChange(true)}>모의 작업 재개</StoreButton></>;
}
export function MockHealthSummary({control,status}:{control:Health['control'];status:Health['status']}){
 return <><p>전체 제어: {control==='stopped'?'중지됨':'실행 허용'} · 최근 실행 기록: {status==='healthy'?'확인됨':'확인 필요'}</p><p>최근 실행 기록에는 수동 실행이 포함될 수 있으며, 24시간 자동 실행 여부는 별도 확인이 필요합니다.</p></>;
}
export function MockLatestResult({latest}:{latest:Latest|null}){
 if(!latest)return <p>아직 기록된 모의 판단이 없습니다.</p>;
 return <div><p>판단 시각: {new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(latest.tickMs))}</p><p>현재 입찰가: {latest.currentBid===null?'확인 불가':`${latest.currentBid.toLocaleString('ko-KR')}원`} · 모의 제안가: {latest.proposedBid===null?'없음':`${latest.proposedBid.toLocaleString('ko-KR')}원`}</p>{latest.blockers.length>0&&<ul>{latest.blockers.map((b,i)=><li key={`${b}-${i}`}>{blockerText[b]||'추가 확인이 필요합니다.'}</li>)}</ul>}</div>;
}

export function AutobidAdminConsoleCandidate(){
 const [draft,setDraft]=useState<Draft|null>(null),[health,setHealth]=useState<Health|null>(null),[busy,setBusy]=useState(false);
 const controlPending=useRef(false);
 const [latest,setLatest]=useState<Latest|null>(null),[latestLoaded,setLatestLoaded]=useState(false);
 const [notice,setNotice]=useState('실제 입찰가를 변경하지 않는 모의 관리 화면입니다.');
 if(process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED!=='true')return null;
 async function post(endpoint:string,body:unknown,expectedUser?:string){return postMemberMock({auth:memberBrowserClient(),endpoint,body,expectedUser})}
 async function load(){if(!health)return;setBusy(true);try{
  const {data:d,user}=await post(timedEndpoint,{action:'load'},health.user);
  if(!Number.isSafeInteger(d.revision)||d.revision<0||!Number.isSafeInteger(d.controlVersion)||d.controlVersion<0||!Number.isInteger(d.minBid)||!Number.isInteger(d.maxBid)||d.minBid<50||d.maxBid>1000||d.minBid>d.maxBid)throw Error('invalid_response');
  const windows=d.strategy===null?[]:d.strategy?.windows;
  if(d.strategy!==null&&(d.strategy?.timezone!=='Asia/Seoul'||d.strategy?.version!==1||!validTimeWindows(windows,d.minBid,d.maxBid)))throw Error('invalid_response');
  setDraft({user,windows,revision:d.revision,controlVersion:d.controlVersion,minBid:d.minBid,maxBid:d.maxBid});setNotice('시간표를 불러왔습니다.');
 }catch{setDraft(null);setHealth(null);setNotice('관리자 권한과 상품 배정을 확인한 뒤 상태를 다시 조회해 주세요.')}finally{setBusy(false)}}
 async function save(windows:TimedBidWindow[]){if(!draft)return false;try{
  await post(timedEndpoint,{action:'save',operationId:crypto.randomUUID(),windows,expectedVersion:draft.revision,expectedControlVersion:draft.controlVersion},draft.user);
  setDraft(null);setNotice('저장 후 최신 시간표를 다시 불러와 주세요.');return true;
 }catch{setDraft(null);setNotice('저장 결과를 확인하지 못했습니다. 최신 시간표를 다시 불러와 주세요.');return false}}
 async function status(expectedUser?:string){
  const {data:d,user}=await post(adminEndpoint,{action:'status'},expectedUser);
  if(!['enabled','stopped'].includes(d.control)||!['healthy','attention'].includes(d.status)||!Array.isArray(d.reasons)||d.reasons.some((r:unknown)=>typeof r!=='string'||!Object.hasOwn(reasonText,r)))throw Error('invalid_response');
  const state={user,control:d.control as Health['control'],status:d.status as Health['status'],reasons:d.reasons as string[]};setHealth(state);return state;
 }
 async function refresh(){setBusy(true);try{const current=await status();if(health&&health.user!==current.user){setDraft(null);setLatest(null);setLatestLoaded(false)}setNotice('운영 상태를 확인했습니다.')}catch{setHealth(null);setDraft(null);setLatest(null);setLatestLoaded(false);setNotice('관리자 로그인과 권한 또는 연결 상태를 확인해 주세요.')}finally{setBusy(false)}}
 async function loadLatest(){if(!health)return;setBusy(true);try{
  const {data:d}=await post(adminEndpoint,{action:'latest'},health.user);const x=d.latest;
  const bid=(n:unknown)=>n===null||(Number.isSafeInteger(n)&&Number(n)>=50&&Number(n)<=1000&&Number(n)%10===0);
  if(x!==null&&(!x||!Number.isSafeInteger(x.tickMs)||x.tickMs<0||x.tickMs>8640000000000000||!bid(x.currentBid)||!bid(x.proposedBid)||!Array.isArray(x.blockers)||x.blockers.length>16||!x.blockers.every((b:unknown)=>typeof b==='string')))throw Error('invalid_response');
  setLatest(x===null?null:{tickMs:x.tickMs,currentBid:x.currentBid,proposedBid:x.proposedBid,blockers:x.blockers});setLatestLoaded(true);setNotice('최신 모의 결과를 확인했습니다.');
 }catch{setLatest(null);setLatestLoaded(false);setHealth(null);setDraft(null);setNotice('모의 결과를 확인하지 못했습니다. 관리자 상태를 다시 확인해 주세요.')}finally{setBusy(false)}}
 async function changeControl(running:boolean){if(!health||controlPending.current)return;controlPending.current=true;setBusy(true);try{
  await post(adminEndpoint,{action:'control',operationId:crypto.randomUUID(),running},health.user);
  // A replayed operation is not proof of the present state.
  const current=await status(health.user);setNotice(current.control===(running?'enabled':'stopped')?(running?'모의 작업 실행을 허용했습니다.':'모의 작업이 전체 중지 상태입니다.'):'현재 제어 상태를 다시 확인해 주세요.');
 }catch{setHealth(null);setDraft(null);setLatest(null);setLatestLoaded(false);setNotice('제어 결과를 확인하지 못했습니다. 상태를 다시 조회해 주세요.')}finally{controlPending.current=false;setBusy(false)}}
 return <div className="space-y-6">
  <StoreCard><StoreBadge tone="warning">모의 운영</StoreBadge><h2>관리자 시간표</h2><p>배정된 상품의 시간표를 관리합니다. 실제 입찰가는 변경되지 않습니다.</p>{health?<StoreButton disabled={busy} onClick={()=>void load()}>시간표 불러오기</StoreButton>:<p>먼저 관리자 상태를 확인해 주세요.</p>}
   {draft&&<AutobidTimeWindowsCandidate key={`${draft.user}:${draft.revision}:${draft.controlVersion}`} initial={draft.windows} minBid={draft.minBid} maxBid={draft.maxBid} save={save}/>}
  </StoreCard>
  <StoreCard><h2>스케줄러 관리</h2><p>전체 중지와 재개는 모의 작업에만 적용됩니다. 실제 입찰가는 변경되지 않습니다.</p><StoreButton disabled={busy} onClick={()=>void refresh()}>상태 확인</StoreButton>
   {health&&<><MockHealthSummary control={health.control} status={health.status}/>{health.reasons.map(r=><p key={r}>{reasonText[r]}</p>)}<div className="mt-4 flex flex-wrap gap-2"><MockControlButtons control={health.control} busy={busy} onChange={running=>void changeControl(running)}/></div></>}
  </StoreCard><p role="status">{notice}</p>
  {health&&<StoreCard><h2>최근 모의 판단</h2><p>실제 입찰가는 변경하지 않은 결과입니다.</p><StoreButton disabled={busy} onClick={()=>void loadLatest()}>최신 모의 결과 보기</StoreButton>{latestLoaded&&<MockLatestResult latest={latest}/>}</StoreCard>}
 </div>;
}
