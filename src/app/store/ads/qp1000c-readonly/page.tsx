"use client";
import {useEffect,useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createShoppingPreviewClient} from '@/lib/shopping-preview-client.mjs';
import {readShoppingPilot,type ShoppingPilotResult} from '@/lib/shopping-pilot-readonly.mjs';

// Temporary diagnostic: this flag controls presentation only. Existing catalog
// authentication, user ownership and account checks remain the access boundary.
export default function Qp1000cReadOnly(){
 const enabled=process.env.NEXT_PUBLIC_SHOPPING_PILOT_READONLY==='true';
 const [message,setMessage]=useState('로그인 상태를 확인해 주세요.');
 const [result,setResult]=useState<ShoppingPilotResult|null>(null);
 const [busy,setBusy]=useState(false);
 const current=useRef<string|null>(null),active=useRef<AbortController|null>(null);
 useEffect(()=>{if(!enabled)return;const client=memberBrowserClient();if(!client)return;let mounted=true,version=0;
  const apply=(id:string|null)=>{current.current=id;active.current?.abort();if(mounted){setResult(null);setBusy(false);setMessage(id?'유니킴 QP1000C의 입찰 상태를 조회할 수 있습니다.':'키츠노드 회원으로 로그인해 주세요.')}};
  const {data}=client.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});
  const initial=version;void client.auth.getSession().then(({data})=>{if(mounted&&version===initial)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;active.current?.abort();data.subscription.unsubscribe()};
 },[enabled]);
 async function inspect(){const owner=current.current,auth=memberBrowserClient(),api=createShoppingPreviewClient({enabled:true});if(!owner||!auth||!api)return;const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setResult(null);setMessage('조회 중입니다.');
  try{const session=await auth.auth.getSession(),token=session.data.session?.access_token;if(!token||session.data.session?.user.id!==owner||current.current!==owner)throw Error('session_changed');const value=await readShoppingPilot({client:api,token,signal:controller.signal,isCurrent:()=>current.current===owner});if(!controller.signal.aborted&&current.current===owner){setResult(value);setMessage('조회 완료. 이 화면은 입찰가를 변경하지 않습니다.')}}catch{if(!controller.signal.aborted&&current.current===owner)setMessage('지정된 계정과 상품을 조회하지 못했습니다. 회원 연결 또는 상품 이름을 확인해 주세요.')}finally{if(!controller.signal.aborted&&current.current===owner)setBusy(false)}
 }
 if(!enabled)return <main><h1>조회 도구를 사용할 수 없습니다.</h1></main>;
 const bid=(value:number|null)=>value===null?'확인 불가':`${value.toLocaleString('ko-KR')}원`;
 return <main><h1>유니킴 QP1000C 읽기 전용 확인</h1><p>캠페인, 그룹과 상품의 입찰 설정을 순서대로 조회하므로 각 결과는 같은 순간의 상태가 아닙니다. 상태는 API 응답 기준이며 실제 광고 집행 여부와 다를 수 있습니다.</p><button type="button" onClick={()=>void inspect()} disabled={busy||!current.current}>{busy?'조회 중':'입찰 상태 확인'}</button><p role="status">{message}</p>{result&&<dl><dt>캠페인 상태 (API)</dt><dd>{result.campaignStatus}</dd><dt>그룹 상태 (API)</dt><dd>{result.groupStatus}</dd><dt>그룹 기본 입찰가</dt><dd>{bid(result.groupBid)}</dd><dt>상품 상태 (API)</dt><dd>{result.productStatus}</dd><dt>상품의 개별 입찰가 필드</dt><dd>{bid(result.productBid)}</dd><dt>그룹 입찰가 사용</dt><dd>{result.useGroupBid===null?'확인 불가':result.useGroupBid?'사용':'사용하지 않음'}</dd></dl>}<p>그룹 입찰가 사용이 켜져 있으면 상품 개별 입찰가 필드가 실제 적용 입찰가와 다를 수 있습니다.</p></main>;
}
