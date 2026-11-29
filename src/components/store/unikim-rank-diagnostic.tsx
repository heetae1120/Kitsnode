'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createShoppingPreviewClient,type RankEstimate} from '@/lib/shopping-preview-client.mjs';
import {readUnikimRankDiagnostic} from '@/lib/unikim-rank-diagnostic.mjs';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from './store-ui';

export function UnikimRankDiagnostic(){
 const [owner,setOwner]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('로그인 상태를 확인하고 있습니다.'),[result,setResult]=useState<RankEstimate|null>(null);
 const [pc,setPc]=useState('1'),[mobile,setMobile]=useState('1');const current=useRef<string|null>(null),active=useRef<AbortController|null>(null);
 useEffect(()=>{const auth=memberBrowserClient();if(!auth){setMessage('회원 로그인을 사용할 수 없습니다.');return}let mounted=true,version=0;
  const apply=(id:string|null)=>{current.current=id;active.current?.abort();active.current=null;if(mounted){setOwner(id);setResult(null);setBusy(false);setMessage(id?'시험 순위를 선택하고 조회하세요.':'로그인 후 이용할 수 있습니다.')}};
  const {data:{subscription}}=auth.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void auth.auth.getSession().then(({data})=>{if(mounted&&version===initial)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;active.current?.abort();subscription.unsubscribe()};
 },[]);
 async function read(){const id=current.current,auth=memberBrowserClient(),client=createShoppingPreviewClient({enabled:process.env.NEXT_PUBLIC_SHOPPING_PREVIEW_ENABLED==='true'});if(!id||!auth||!client){setMessage('조회 기능을 사용할 수 없습니다.');return}
  const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setResult(null);setMessage('추정치를 조회하고 있습니다.');
  try{const session=await auth.auth.getSession(),token=session.data.session?.access_token;if(!token||session.data.session?.user.id!==id||current.current!==id)throw Error('session');
   const value=await readUnikimRankDiagnostic({client,token,signal:controller.signal,isCurrent:()=>current.current===id,pcPosition:Number(pc),mobilePosition:Number(mobile)});
   if(!controller.signal.aborted&&current.current===id){setResult(value);setMessage(value.status==='comparison_available'?'네이버 추정치를 조회했습니다.':'네이버 추정치를 확인할 수 없습니다.');}
  }catch{if(!controller.signal.aborted&&current.current===id)setMessage('광고계정, 상품 또는 추정치를 확인할 수 없습니다.');}
  finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 return <><StoreHeading title="유니킴 상품 순위 추정 시험" description="QP1000C 광고의 추정 입찰 금액을 조회합니다."/><StoreCard><StoreBadge tone="warning">읽기 전용 시험</StoreBadge>
  <p>네이버 추정치는 실제 노출 순위가 아니며 PC와 모바일의 동시 순위도 보장하지 않습니다. 선택한 숫자는 조회 시험용으로 저장되지 않습니다. 실제 입찰가는 변경하지 않습니다.</p>
  {!owner?<Link className="store-text-link" href="/store/login/">로그인 후 이용하기</Link>:<>
   <label htmlFor="trial-pc">PC 시험 순위</label><select id="trial-pc" value={pc} onChange={e=>{setPc(e.target.value);setResult(null)}}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}위</option>)}</select>
   <label htmlFor="trial-mobile">모바일 시험 순위</label><select id="trial-mobile" value={mobile} onChange={e=>{setMobile(e.target.value);setResult(null)}}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}위</option>)}</select>
   <StoreButton type="button" disabled={busy} onClick={()=>void read()}>순위 추정 조회</StoreButton></>}
  <p role="status">{message}</p>{result?.status==='comparison_available'&&result.pc&&result.mobile&&<p>PC {result.pc.position}위 추정 {result.pc.bid.toLocaleString('ko-KR')}원 · 모바일 {result.mobile.position}위 추정 {result.mobile.bid.toLocaleString('ko-KR')}원</p>}
 </StoreCard></>;
}
