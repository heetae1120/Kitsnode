'use client';
import {useEffect,useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createQp1000cOwnerApprovalClient,type ApprovalStatus} from '@/lib/qp1000c-owner-approval-client.mjs';
import {QP_APPROVAL_POLICY_TEXT} from '@/lib/qp1000c-approval-policy.mjs';
import {createQp1000cOneShotClient} from '@/lib/qp1000c-one-shot-client.mjs';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from './store-ui';

// Unmounted and off by default. Server must independently enforce ownership,
// session, expiry and scope; rendering this screen never grants authorization.
export function Qp1000cOwnerApprovalCandidate(){
 const enabled=process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED==='true';
 const executionEnabled=process.env.NEXT_PUBLIC_QP1000C_EXECUTION_ENABLED==='true';
 const [user,setUser]=useState<string|null>(null),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false);
 const [executionAttempted,setExecutionAttempted]=useState(false);
 const [state,setState]=useState<ApprovalStatus|null>(null),[message,setMessage]=useState('로그인 상태를 확인해 주세요.');
 const current=useRef<string|null>(null),inFlight=useRef(false),attempted=useRef(false),active=useRef<AbortController|null>(null);
 useEffect(()=>{if(!enabled)return;const auth=memberBrowserClient();if(!auth)return;let mounted=true,version=0;
  const apply=(id:string|null)=>{current.current=id;active.current?.abort();active.current=null;inFlight.current=false;if(mounted){setUser(id);setChecked(false);setState(null);setBusy(false);setMessage(id?'본인 광고계정 여부를 확인한 뒤 승인할 수 있습니다.':'키츠노드 회원으로 로그인해 주세요.')}};
  const {data:{subscription}}=auth.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void auth.auth.getSession().then(({data})=>{if(mounted&&version===initial)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;active.current?.abort();subscription.unsubscribe()};
 },[enabled]);
 async function perform(action:'approve'|'revoke'|'status'){
  if(inFlight.current||!current.current||(action==='approve'&&!checked))return;
  const auth=memberBrowserClient(),client=createQp1000cOwnerApprovalClient({enabled});if(!auth||!client)return;
  const owner=current.current,controller=new AbortController();inFlight.current=true;active.current=controller;setBusy(true);setMessage('확인 중입니다.');
  try{
   const {data}=await auth.auth.getSession(),session=data.session;if(!session?.access_token||session.user.id!==owner||current.current!==owner)throw Error('session_changed');
   const result=await client.request(session.access_token,action,controller.signal);
   if(!controller.signal.aborted&&current.current===owner){setState(result);setChecked(false);setMessage(result.status==='approved'?'승인이 기록됐습니다.':'승인 상태를 확인했습니다.');}
  }catch{if(!controller.signal.aborted&&current.current===owner){setState(null);setChecked(false);setMessage('처리 결과를 확인하지 못했습니다. 다시 승인하지 말고 승인 상태를 먼저 확인해 주세요.');}}
  finally{if(active.current===controller){active.current=null;inFlight.current=false;setBusy(false)}}
 }
 async function execute(){
  if(inFlight.current||attempted.current||!current.current||state?.status!=='approved'||Date.parse(state.expiresAt)<=Date.now())return;
  const auth=memberBrowserClient(),client=createQp1000cOneShotClient({enabled:executionEnabled});if(!auth||!client)return;
  const owner=current.current,controller=new AbortController();inFlight.current=true;active.current=controller;setBusy(true);setMessage('단발 시험 결과를 확인하고 있습니다. 창을 닫지 마세요.');
  try{
   const {data}=await auth.auth.getSession(),session=data.session;if(!session?.access_token||session.user.id!==owner||current.current!==owner)throw Error('session_changed');
   // Once the request may have been sent, never provide a second click in
   // this page lifecycle. Durable server claim must also prevent later retries.
   attempted.current=true;setExecutionAttempted(true);
   const result=await client.execute(session.access_token,controller.signal);
   if(!controller.signal.aborted&&current.current===owner){setState(null);setMessage(result.status==='restored'?'610원 변경과 600원 복원을 확인했습니다.':'시험 결과를 확인해야 합니다. 다시 실행하지 말고 담당자에게 알려 주세요.');}
  }catch{if(!controller.signal.aborted&&current.current===owner){setState(null);setMessage(attempted.current?'시험 결과를 확인하지 못했습니다. 다시 실행하지 말고 담당자에게 알려 주세요.':'로그인 상태를 확인하지 못했습니다.');}}
  finally{if(active.current===controller){active.current=null;inFlight.current=false;setBusy(false)}}
 }
 if(!enabled)return null;
 return <><StoreHeading title="QP1000C 입찰 변경 시험 승인" description="유니킴 상품 한 건의 단발 시험에 대한 동의"/><StoreCard>
  <StoreBadge tone="warning">1회 시험</StoreBadge>
  <p>{QP_APPROVAL_POLICY_TEXT}</p>
  {user&&<><label><input type="checkbox" checked={checked} disabled={busy||executionAttempted} onChange={e=>setChecked(e.target.checked)}/> 위 시험 범위와 철회 안내를 확인했습니다.</label><div><StoreButton type="button" disabled={busy||!checked||executionAttempted} onClick={()=>void perform('approve')}>시험 승인</StoreButton><StoreButton type="button" disabled={busy} onClick={()=>void perform('status')}>승인 상태 확인</StoreButton><StoreButton type="button" disabled={busy} onClick={()=>void perform('revoke')}>승인 철회</StoreButton>{executionEnabled&&<StoreButton type="button" disabled={busy||executionAttempted||state?.status!=='approved'} onClick={()=>void execute()}>승인된 1회 시험 실행</StoreButton>}</div></>}
  <p role="status">{message}</p>{state?.status==='approved'&&<p>승인 만료: {new Date(state.expiresAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p>}
 </StoreCard></>;
}
