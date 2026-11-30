'use client';

import {useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {postMemberMock} from '@/lib/autobid-member-request-candidate.mjs';
import {validTimeWindows,type TimedBidWindow} from '@/lib/autobid-time-windows-candidate.mjs';
import {AutobidTimeWindowsCandidate} from './autobid-time-windows-candidate';
import {StoreButton,StoreCard,StoreBadge} from './store-ui';

// Unmounted mock-only candidate; URLs and server configuration do not exist
// until separately deployed. Browser visibility is never authorization.
const base='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1';
const timedEndpoint=`${base}/kitsnode-autobid-formal-timetable-candidate`;
const adminEndpoint=`${base}/kitsnode-autobid-formal-admin-candidate`;
type Draft={user:string;windows:TimedBidWindow[];revision:number;controlVersion:number;minBid:number;maxBid:number};
type Health={user:string;control:'enabled'|'stopped';status:'healthy'|'attention';reasons:string[]};
const reasonText:Record<string,string>={observation_unavailable:'스케줄러 상태를 확인하지 못했습니다.',missing_ticks:'예정된 실행을 확인하지 못했습니다.',unfinished_ticks:'완료되지 않은 작업이 있습니다.',execution_failures:'최근 작업에 실패가 있습니다.'};

// Displayed only after the server has returned an authorized mock status.
// The server and database independently authenticate every control request.
export function MockControlButtons({control,busy,onChange}:{control:Health['control'];busy:boolean;onChange:(running:boolean)=>void}){
 return <><StoreButton disabled={busy||control==='stopped'} onClick={()=>onChange(false)}>모의 작업 전체 중지</StoreButton><StoreButton className="store-button--secondary" disabled={busy||control==='enabled'} onClick={()=>onChange(true)}>모의 작업 재개</StoreButton></>;
}

export function AutobidAdminConsoleCandidate(){
 const [draft,setDraft]=useState<Draft|null>(null),[health,setHealth]=useState<Health|null>(null),[busy,setBusy]=useState(false);
 const controlPending=useRef(false);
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
 async function refresh(){setBusy(true);try{const current=await status();if(draft&&draft.user!==current.user)setDraft(null);setNotice('운영 상태를 확인했습니다.')}catch{setHealth(null);setDraft(null);setNotice('관리자 로그인과 권한 또는 연결 상태를 확인해 주세요.')}finally{setBusy(false)}}
 async function changeControl(running:boolean){if(!health||controlPending.current)return;controlPending.current=true;setBusy(true);try{
  await post(adminEndpoint,{action:'control',operationId:crypto.randomUUID(),running},health.user);
  // A replayed operation is not proof of the present state.
  const current=await status(health.user);setNotice(current.control===(running?'enabled':'stopped')?(running?'모의 스케줄러를 재개했습니다.':'모의 스케줄러가 전체 중지 상태입니다.'):'현재 제어 상태를 다시 확인해 주세요.');
 }catch{setHealth(null);setDraft(null);setNotice('제어 결과를 확인하지 못했습니다. 상태를 다시 조회해 주세요.')}finally{controlPending.current=false;setBusy(false)}}
 return <div className="space-y-6">
  <StoreCard><StoreBadge tone="warning">모의 운영</StoreBadge><h2>관리자 시간표</h2><p>배정된 상품의 시간표를 관리합니다. 실제 입찰가는 변경되지 않습니다.</p>{health?<StoreButton disabled={busy} onClick={()=>void load()}>시간표 불러오기</StoreButton>:<p>먼저 관리자 상태를 확인해 주세요.</p>}
   {draft&&<AutobidTimeWindowsCandidate key={`${draft.user}:${draft.revision}:${draft.controlVersion}`} initial={draft.windows} minBid={draft.minBid} maxBid={draft.maxBid} save={save}/>}
  </StoreCard>
  <StoreCard><h2>스케줄러 관리</h2><p>전체 중지와 재개는 모의 작업에만 적용됩니다. 실제 입찰가는 변경되지 않습니다.</p><StoreButton disabled={busy} onClick={()=>void refresh()}>상태 확인</StoreButton>
   {health&&<><p>전체 제어: {health.control==='stopped'?'중지됨':'실행 허용'} · 실행 상태: {health.status==='healthy'?'정상':'확인 필요'}</p>{health.reasons.map(r=><p key={r}>{reasonText[r]}</p>)}<div className="mt-4 flex flex-wrap gap-2"><MockControlButtons control={health.control} busy={busy} onChange={running=>void changeControl(running)}/></div></>}
  </StoreCard><p role="status">{notice}</p>
 </div>;
}
