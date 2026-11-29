'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {SHOPPING_SHADOW_POLICY} from '@/lib/shopping-shadow-consent-policy.mjs';
import {createMemoryShadowClient,type MemoryRule,type MemoryStatus} from '@/lib/shopping-memory-shadow-client.mjs';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from './store-ui';

type Action='status'|'consent'|'save'|'start'|'stop'|'revoke';
const storageKey=(owner:string,id:string)=>`kits-memory-shadow-v1:${owner}:${id}`;
const client=()=>createMemoryShadowClient({enabled:process.env.NEXT_PUBLIC_SHOPPING_MEMORY_SHADOW_API_ENABLED==='true',url:process.env.NEXT_PUBLIC_SHOPPING_MEMORY_SHADOW_URL});

export function ShoppingMemoryShadowMemberCandidate(){
 const [owner,setOwner]=useState<string|null>(null),[status,setStatus]=useState<MemoryStatus|null>(null),[busy,setBusy]=useState(false),[stopping,setStopping]=useState(false),[uncertain,setUncertain]=useState(true),[accepted,setAccepted]=useState(false),[message,setMessage]=useState('로그인 후 시험 상태를 확인해 주세요.');
 const [reference,setReference]=useState('600'),[min,setMin]=useState('50'),[max,setMax]=useState('1000'),[step,setStep]=useState('100');
 const current=useRef<string|null>(null),generation=useRef(0),normal=useRef(false),priority=useRef(false);
 useEffect(()=>{const auth=memberBrowserClient();if(!auth){setMessage('회원 로그인을 사용할 수 없습니다.');return;}let mounted=true,version=0;
  const apply=(id:string|null)=>{generation.current++;current.current=id;if(mounted){setOwner(id);setStatus(null);setAccepted(false);setUncertain(true);setMessage(id?'서버 시험 상태를 확인해 주세요.':'로그인 후 이용할 수 있습니다.')}};
  const {data:{subscription}}=auth.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void auth.auth.getSession().then(({data})=>{if(mounted&&initial===version)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;generation.current++;subscription.unsubscribe()};
 },[]);
 async function perform(action:Action,rule?:MemoryRule){
  const urgent=action==='stop'||action==='revoke';if(urgent?priority.current:normal.current)return;
  const id=current.current,auth=memberBrowserClient(),api=client();if(!id||!auth||!api){setMessage('서버 메모리 시험은 아직 연결되지 않았습니다.');return;}
  if(action!=='status'&&(!status||(!urgent&&uncertain))){setMessage('시험 상태를 다시 확인해 주세요.');return;}
  if(action==='consent'&&!accepted)return;
  if(urgent){priority.current=true;generation.current++;setStopping(true)}else{normal.current=true;setBusy(true)}
  const gen=generation.current,controller=new AbortController();let operationId:string|undefined;
  try{
   const session=await auth.auth.getSession(),token=session.data.session?.access_token;if(!token||session.data.session?.user.id!==id||current.current!==id)throw Error('session');
   if(action!=='status'){
    operationId=crypto.randomUUID();
    // One key per operation avoids lost updates across tabs. No bearer or rule is stored.
    try{localStorage.setItem(storageKey(id,operationId),JSON.stringify({instanceId:status!.instanceId}));}catch{setUncertain(true);setMessage('요청 확인 정보를 저장하지 못했습니다.');return;}
   }
   const result=await api.request({token,action,instanceId:status?.instanceId,operationId,revision:status?.revision,rule,signal:controller.signal});
   if(current.current!==id||gen!==generation.current)return;
   if(!result.ok){
    if(result.reason==='invalid'&&operationId){try{localStorage.removeItem(storageKey(id,operationId));setMessage('입력한 금액과 10원 단위를 확인해 주세요.');return}catch{/* fail closed */}}
    setUncertain(true);if(action==='status'||result.reason==='expired')setStatus(null);setMessage(result.reason==='expired'?'시험 시간이 끝나 임시 기록이 삭제됐습니다.':'시험 서버 결과를 확인하지 못했습니다. 상태를 확인해 주세요.');return;
   }
   if(action!=='status'){
    try{localStorage.removeItem(storageKey(id,operationId!))}catch{setUncertain(true);setStatus(null);setMessage('요청 확인 정보를 확인하지 못했습니다.');return;}
    setUncertain(true);setStatus(result.data);setAccepted(false);setMessage('요청을 처리했습니다. 서버 상태를 다시 확인해 주세요.');return;
   }
   const instanceId=result.data.instanceId;let unresolved=false;
   try{
    const prefix=`kits-memory-shadow-v1:${id}:`,keys=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter((x):x is string=>!!x&&x.startsWith(prefix));
    for(const key of keys){const pendingId=key.slice(prefix.length),stored=JSON.parse(localStorage.getItem(key)||'null');
     if(!stored||typeof stored.instanceId!=='string'){unresolved=true;continue}
     if(stored.instanceId!==instanceId){localStorage.removeItem(key);continue}
     const check=await api.request({token,action:'operationStatus',instanceId,operationId:pendingId,signal:controller.signal});
     if(!check.ok||check.data.operation!=='completed'){unresolved=true;continue}localStorage.removeItem(key);
    }
   }catch{unresolved=true}
   if(current.current!==id||gen!==generation.current)return;
   const latest=await api.request({token,action:'status',signal:controller.signal});if(current.current!==id||gen!==generation.current)return;
   if(!latest.ok||latest.data.instanceId!==instanceId){setStatus(null);setUncertain(true);setMessage('서버 시험이 다시 시작됐습니다. 상태를 다시 확인해 주세요.');return;}
   setStatus(latest.data);setUncertain(unresolved||priority.current);setMessage(unresolved?'확인되지 않은 요청이 있습니다. 중지 또는 동의 철회만 요청할 수 있습니다.':'서버 메모리 시험 상태를 확인했습니다. 실제 입찰은 실행되지 않습니다.');
  }catch{if(current.current===id&&gen===generation.current){if(action==='status')setStatus(null);setUncertain(true);setMessage('시험 상태를 확인하지 못했습니다. 다시 확인해 주세요.')}}
  finally{if(urgent){priority.current=false;setStopping(false)}else{normal.current=false;setBusy(false)}}
 }
 function save(event:FormEvent<HTMLFormElement>){event.preventDefault();if([reference,min,max,step].some(x=>!/^\d+$/.test(x))){setMessage('입찰 금액을 숫자로 입력해 주세요.');return}void perform('save',{referenceBid:Number(reference),minBid:Number(min),maxBid:Number(max),maxChange:Number(step)});}
 return <><StoreHeading title="유니킴 쇼핑 상품 모의 입찰" description="실제 입찰을 변경하지 않는 회원 연결 시험"/><StoreCard><StoreBadge tone="warning">서버 메모리 임시 시험</StoreBadge>
  <p>실제 입찰가 변경과 자동 실행은 제공하지 않습니다. 이 시험 동의는 실제 자동입찰 변경 동의가 아니며 실제 자동입찰을 시작할 권한을 부여하지 않습니다.</p>
  <p>동의와 규칙, 모의 시작 상태는 서버 메모리에만 임시 보관됩니다. 서버가 종료되거나 재시작되면 모두 사라지며 다시 설정해야 합니다. 시험 기록은 영구 저장되지 않습니다.</p>
  <p>대상은 유니킴 QP1000C입니다. 목표 순위와 시간표는 이번 모의 시험에 연결되지 않습니다.</p>
  {!owner?<p><Link className="store-text-link" href="/store/login/">로그인 후 이용하기</Link></p>:<StoreButton disabled={busy} onClick={()=>void perform('status')}>서버 시험 상태 확인</StoreButton>}
  <p role="status">{message}</p>
  {owner&&status&&<><p>시험 종료 예정: {new Date(status.expiresAt).toLocaleString('ko-KR')}</p><h2>모의 동의</h2><p>{SHOPPING_SHADOW_POLICY.text}</p><p>시험 문안 버전: {SHOPPING_SHADOW_POLICY.version}</p>
   <label><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/> 시험용 동의와 임시 보관을 확인했습니다.</label>
   <div><StoreButton disabled={busy||stopping||uncertain||!accepted||status.consent} onClick={()=>void perform('consent')}>모의 동의</StoreButton> <StoreButton disabled={stopping} onClick={()=>void perform('revoke')}>모의 동의 철회</StoreButton></div>
   <p>모의 동의: {status.consent?'기록됨':'없음'}</p><h2>모의 규칙</h2><form onSubmit={save}>
   <label htmlFor="memory-reference">수동 기준 입찰가</label><input id="memory-reference" inputMode="numeric" value={reference} onChange={e=>setReference(e.target.value)}/>
   <label htmlFor="memory-min">최소 입찰가</label><input id="memory-min" inputMode="numeric" value={min} onChange={e=>setMin(e.target.value)}/>
   <label htmlFor="memory-max">최대 입찰가</label><input id="memory-max" inputMode="numeric" value={max} onChange={e=>setMax(e.target.value)}/>
   <label htmlFor="memory-step">최대 변경 금액</label><input id="memory-step" inputMode="numeric" value={step} onChange={e=>setStep(e.target.value)}/>
   <StoreButton type="submit" disabled={busy||stopping||uncertain||!status.consent||status.state==='running'}>모의 규칙 임시 저장</StoreButton></form><p>최대 입찰가는 일일 광고비 한도가 아닙니다.</p>
   <h2>서버 모의 상태</h2><p>{status.state==='running'?'모의 시작됨':'모의 중지됨'} · 현재 입찰가 {status.currentBid===null?'확인 필요':`${status.currentBid}원`} · 모의 제안 {status.proposal===null?'없음':`${status.proposal}원`}</p>
   <p>모의 시작은 운영자 권한이 필요하며, 모의 중지와 동의 철회는 광고주도 요청할 수 있습니다.</p>
   <StoreButton disabled={busy||stopping||uncertain||!status.consent||!status.rule||status.state==='running'} onClick={()=>void perform('start')}>운영자 모의 시작</StoreButton> <StoreButton disabled={stopping} onClick={()=>void perform('stop')}>모의 중지</StoreButton>
  </>}
 </StoreCard></>;
}
