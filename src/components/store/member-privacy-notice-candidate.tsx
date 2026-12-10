'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';

type Result={data:unknown;error:unknown};
type Client={rpc:(name:string,args?:Record<string,unknown>)=>PromiseLike<Result>};

/** Disabled candidate. A notice acknowledgement is not collection consent. */
export function MemberPrivacyNoticeCandidate({client,userId,basePath=''}:{client:Client;userId:string;basePath?:string}) {
 const [state,setState]=useState<'checking'|'needed'|'done'|'error'>('checking');
 const [checked,setChecked]=useState(false),[busy,setBusy]=useState(false);
 const generation=useRef(0),inFlight=useRef(false);
 useEffect(()=>{const ticket=++generation.current;setState('checking');setChecked(false);
  void Promise.resolve(client.rpc('kitsnode_privacy_notice_followup_pending_candidate')).then(({data,error})=>{
   if(ticket!==generation.current)return;
   setState(error||typeof data!=='boolean'?'error':data?'needed':'done');
  }).catch(()=>{if(ticket===generation.current)setState('error')});
  return()=>{generation.current++};
 },[client,userId]);
 async function submit(event:FormEvent){
  event.preventDefault();if(!checked||inFlight.current)return;inFlight.current=true;setBusy(true);
  const ticket=generation.current;
  try {const {data,error}=await client.rpc('kitsnode_acknowledge_privacy_notice_candidate',{p_expected_user:userId,p_acknowledged:true});
   if(ticket===generation.current)setState(!error&&data==='acknowledged'?'done':'error');
  }catch{if(ticket===generation.current)setState('error')}
  finally{inFlight.current=false;if(ticket===generation.current)setBusy(false)}
 }
 if(state==='done')return null;
 if(state==='checking')return <p role="status">개인정보 처리 안내를 확인하고 있습니다.</p>;
 if(state==='error')return <p role="alert">개인정보 처리 안내를 확인하지 못했습니다. 다시 로그인해 주세요.</p>;
 return <section aria-label="개인정보 처리방침 변경 안내">
  <h2>개인정보 처리방침 변경 안내</h2>
  <p>회원 정보 관리, 서비스 이용 안내 메일 및 요청한 상담 연락에 관한 내용을 확인해 주세요.</p>
  <form onSubmit={event=>void submit(event)}>
   <label><input type="checkbox" checked={checked} onChange={event=>setChecked(event.target.checked)} disabled={busy}/> <a href={`${basePath}/privacy/2026-12-10/`} target="_blank" rel="noopener noreferrer">개인정보 처리방침</a>을 확인했습니다.</label>
   <button type="submit" disabled={!checked||busy}>{busy?'확인 중…':'확인'}</button>
  </form>
 </section>;
}
