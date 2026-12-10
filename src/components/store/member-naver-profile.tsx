'use client';
import {useRef,useState} from 'react';

type Client={rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>};
export function MemberNaverProfile({client,userId,onComplete,providerProfile=null}:{client:Client;userId:string;onComplete:()=>void;providerProfile?:{name:string;phone:string;email:string}|null}) {
 const [age,setAge]=useState(false),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const inFlight=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(inFlight.current||!age)return;
  inFlight.current=true;setBusy(true);setMessage('');
  try{
   const result=await client.rpc('kitsnode_complete_naver_profile_v3',{p_expected_user:userId,p_name:consent?(providerProfile?.name||''):'',p_phone:consent?(providerProfile?.phone||''):'',p_contact_email:consent?(providerProfile?.email||''):'',p_age_confirmed:age,p_collection_consent:consent});
   if(!result.error&&['created','updated'].includes(String(result.data))){onComplete();return;}
   setMessage('회원 정보를 저장하지 못했습니다. 로그인 상태를 확인하고 다시 시도해 주세요.');
  }catch{setMessage('회원 정보를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.');}
  finally{inFlight.current=false;setBusy(false)}
 }
 return <section aria-label="네이버 회원 정보 등록"><h2>회원 이용 안내</h2><p>네이버에서 제공한 정보만 저장하며, 제공되지 않은 정보는 나중에 내 정보에서 입력할 수 있어요.</p><form onSubmit={e=>void submit(e)}><p>회원 관리, 서비스 안내 메일 및 요청하신 상담 연락을 위해 이름, 연락 이메일, 휴대폰 번호를 수집합니다. 회원 관계가 유지되는 동안 보관하며 탈퇴 요청 시 확인 후 처리합니다. 동의하지 않아도 가입할 수 있으며 연락 정보가 필요한 안내와 상담은 제한될 수 있습니다.</p><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/> [선택] 회원 연락 정보 수집 및 이용에 동의합니다.</label><label><input type="checkbox" checked={age} onChange={e=>setAge(e.target.checked)} disabled={busy}/> 만 14세 이상입니다.</label><button type="submit" disabled={busy||!age}>{busy?'저장 중…':'동의하고 시작하기'}</button></form>{message&&<p role="alert">{message}</p>}</section>;
}
