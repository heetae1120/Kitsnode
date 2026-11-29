'use client';
import {useEffect,useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {readQpPeriod,type QpPeriodResult} from '@/lib/qp1000c-period-read-client.mjs';

// Temporary diagnostics, built OFF by default. Authentication and owner scope
// are enforced by the independent server, never by this presentation flag.
export default function QpPeriodReadOnly(){
 const enabled=process.env.NEXT_PUBLIC_QP_PERIOD_READ_ENABLED==='true';
 const [user,setUser]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('로그인 상태를 확인해 주세요.'),[result,setResult]=useState<QpPeriodResult|null>(null);
 const current=useRef<string|null>(null),active=useRef<AbortController|null>(null);
 useEffect(()=>{if(!enabled)return;const client=memberBrowserClient();if(!client)return;let mounted=true,version=0;
  const apply=(id:string|null)=>{current.current=id;active.current?.abort();active.current=null;if(mounted){setUser(id);setResult(null);setBusy(false);setMessage(id?'캠페인 기간을 조회할 수 있습니다.':'키츠노드 회원으로 로그인해 주세요.')}};
  const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void client.auth.getSession().then(({data})=>{if(mounted&&version===initial)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;current.current=null;active.current?.abort();subscription.unsubscribe()};
 },[enabled]);
 async function inspect(){const owner=current.current,auth=memberBrowserClient();if(!owner||!auth)return;const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setResult(null);setMessage('조회 중입니다.');
  try{const {data}=await auth.auth.getSession(),session=data.session;if(!session?.access_token||session.user.id!==owner||current.current!==owner)throw Error('session_changed');const value=await readQpPeriod({token:session.access_token,signal:controller.signal});if(!controller.signal.aborted&&current.current===owner){setResult(value);setMessage('조회 완료. 광고 설정은 변경하지 않았습니다.')}}
  catch{if(!controller.signal.aborted&&current.current===owner)setMessage('캠페인 기간을 조회하지 못했습니다. 계정 연결과 로그인 상태를 확인해 주세요.')}finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 if(!enabled)return <main><h1>조회 도구를 사용할 수 없습니다.</h1></main>;
 const date=(value:string|null)=>value??'확인 불가';
 return <main><h1>유니킴 QP1000C 캠페인 기간 확인</h1><p>네이버 API에 기록된 기간만 조회합니다. 광고와 입찰가는 변경하지 않습니다.</p><button type="button" disabled={!user||busy} onClick={()=>void inspect()}>{busy?'조회 중':'캠페인 기간 조회'}</button><p role="status">{message}</p>{result&&<dl><dt>기간 설정 사용</dt><dd>{result.usePeriod===null?'확인 불가':result.usePeriod?'사용':'사용하지 않음'}</dd><dt>시작 시각</dt><dd>{date(result.periodStart)}</dd><dt>종료 시각</dt><dd>{date(result.periodEnd)}</dd><dt>API 상태</dt><dd>{result.status??'확인 불가'}</dd><dt>사용자 중지 설정</dt><dd>{result.userLock===null?'확인 불가':result.userLock?'중지':'중지 아님'}</dd><dt>조회 시각</dt><dd>{result.observedAt}</dd></dl>}</main>;
}
