'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createShoppingPreviewClient} from '@/lib/shopping-preview-client.mjs';
import {readShoppingPilot,type ShoppingPilotResult} from '@/lib/shopping-pilot-readonly.mjs';
import {simulateShoppingPilot} from '@/lib/shopping-pilot-simulation.mjs';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from './store-ui';

const format=(value:number|null|undefined)=>typeof value==='number'?`${value.toLocaleString('ko-KR')}원`:'확인 불가';

// Pilot screen only: the server catalog enforces account ownership. There is
// no rule save, scheduler, master-report creation or bid write on this screen.
export function ShoppingPilotSimulationPanel(){
 const [user,setUser]=useState<string|null>(null),[message,setMessage]=useState('로그인 상태를 확인하고 있습니다.'),[busy,setBusy]=useState(false);
 const [result,setResult]=useState<ShoppingPilotResult|null>(null),[proposal,setProposal]=useState<number|null>(null);
 const [reference,setReference]=useState(''),[min,setMin]=useState('50'),[max,setMax]=useState('1000'),[change,setChange]=useState('100');
 const current=useRef<string|null>(null),active=useRef<AbortController|null>(null);
 useEffect(()=>{const auth=memberBrowserClient();if(!auth){setMessage('회원 로그인을 사용할 수 없습니다.');return;}let mounted=true,version=0;
  const apply=(id:string|null)=>{current.current=id;active.current?.abort();active.current=null;if(mounted){setUser(id);setResult(null);setProposal(null);setBusy(false);setMessage(id?'유니킴 상품의 현재 상태를 조회해 주세요.':'로그인 후 이용할 수 있습니다.');}};
  const {data:{subscription}}=auth.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void auth.auth.getSession().then(({data})=>{if(mounted&&version===initial)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;active.current?.abort();subscription.unsubscribe()};
 },[]);
 async function read(){const owner=current.current,auth=memberBrowserClient(),client=createShoppingPreviewClient({enabled:process.env.NEXT_PUBLIC_SHOPPING_PREVIEW_ENABLED==='true'});if(!owner||!auth||!client){setMessage('조회 기능을 사용할 수 없습니다.');return;}
  const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setResult(null);setProposal(null);setMessage('현재 상품 상태를 확인하고 있습니다.');
  try{const session=await auth.auth.getSession(),token=session.data.session?.access_token;if(!token||session.data.session?.user.id!==owner||current.current!==owner)throw Error('session_changed');
   const value=await readShoppingPilot({client,token,signal:controller.signal,isCurrent:()=>current.current===owner});
   if(!controller.signal.aborted&&current.current===owner){setResult(value);setMessage('조회한 정보를 바탕으로 모의 금액을 계산할 수 있습니다.');}
  }catch{if(!controller.signal.aborted&&current.current===owner)setMessage('지정된 광고계정과 상품을 확인하지 못했습니다. 연결 상태를 확인해 주세요.');}
  finally{if(active.current===controller){active.current=null;setBusy(false);}}
 }
 function calculate(event:FormEvent){event.preventDefault();setProposal(null);
  if(!result||result.useGroupBid!==false||result.productBid===null){setMessage('상품의 개별 입찰가를 확인해야 모의 계산을 할 수 있습니다.');return;}
  const values=[reference,min,max,change];if(values.some(value=>!/^\d+$/.test(value))){setMessage('금액을 숫자로 입력해 주세요.');return;}
  const computed=simulateShoppingPilot({current:result.productBid,reference:Number(reference),min:Number(min),max:Number(max),change:Number(change)});
  if(!computed.ok||computed.proposed===undefined){setMessage(computed.reason==='current_outside_bounds'?'현재 입찰가가 설정 범위 밖입니다. 범위를 확인해 주세요.':'입력한 금액과 제한 범위를 확인해 주세요.');return;}
  setProposal(computed.proposed);setMessage('입력한 기준값으로 모의 계산했습니다.');
 }
 const changeInput=(set:(value:string)=>void,value:string)=>{set(value);setProposal(null)};
 return <><StoreHeading title="유니킴 쇼핑 상품 모의 입찰" description="QP1000C 상품의 입찰 금액을 가정해 확인합니다."/><StoreCard>
  <StoreBadge tone="warning">모의 계산</StoreBadge><p>실제 입찰가 변경과 자동 실행은 제공하지 않습니다. 입력값은 저장되지 않습니다.</p>
  {!user?<p><Link className="store-text-link" href="/store/login/">로그인 후 이용하기</Link></p>:<StoreButton type="button" disabled={busy} onClick={()=>void read()}>상품 상태 조회</StoreButton>}
  <p role="status">{message}</p>
  {result&&<><p>그룹 기본 입찰가 {format(result.groupBid)} · 상품 입찰가 필드 {format(result.productBid)}</p>
   <p>{result.useGroupBid===true?'그룹 기본 입찰가를 사용합니다. 개별 입찰로 전환해야 상품별 계산을 진행할 수 있습니다.':result.useGroupBid===false?'상품별 입찰가를 사용합니다.':'입찰가 적용 방식을 확인할 수 없습니다.'}</p>
   <p>네이버 API의 상태는 실제 광고 집행 여부와 다를 수 있으며, 캠페인·그룹·상품은 순서대로 조회합니다.</p>
   <form onSubmit={calculate}>
    <label htmlFor="pilot-reference">가정할 기준 입찰가</label><input id="pilot-reference" inputMode="numeric" required value={reference} onChange={e=>changeInput(setReference,e.target.value)}/>
    <label htmlFor="pilot-min">최소 입찰가</label><input id="pilot-min" inputMode="numeric" required value={min} onChange={e=>changeInput(setMin,e.target.value)}/>
    <label htmlFor="pilot-max">최대 입찰가</label><input id="pilot-max" inputMode="numeric" required value={max} onChange={e=>changeInput(setMax,e.target.value)}/>
    <label htmlFor="pilot-change">한 번에 바꿀 최대 금액</label><input id="pilot-change" inputMode="numeric" required value={change} onChange={e=>changeInput(setChange,e.target.value)}/>
    <StoreButton type="submit" disabled={busy||result.useGroupBid!==false||result.productBid===null}>모의 금액 계산</StoreButton>
   </form>
   {proposal!==null&&<p role="status">현재 {format(result.productBid)} → 모의 {format(proposal)}. 추정 순위나 실제 입찰가가 아닙니다.</p>}
  </>}
 </StoreCard><Link className="store-text-link" href="/store/ads/">광고 성과 분석으로 돌아가기</Link></>;
}
