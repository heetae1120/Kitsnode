'use client';

import Link from 'next/link';
import {useEffect,useMemo,useRef,useState} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {AutobidLiveConsentCandidate,sendBoundConsent} from './autobid-live-consent-candidate';
import {StoreButton,StoreCard} from './store-ui';

// Fixed origin prevents a configuration mistake from sending member tokens to
// an arbitrary host. The server must still authorize each scope and operation.
const endpoint='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-autobid-live-consent';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v);
type ConsentScope={scopeId:string;account:string;campaign:string;group:string;product:string};
type MemberSession={userId:string;accessToken:string};

// Server-provided list only; selecting an ID never grants access to it.
export function parseConsentScopes(value:unknown):ConsentScope[]|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const d=value as Record<string,unknown>;
 if(d.ok!==true||d.mode!=='draft_only'||d.execution!=='disabled'||!Array.isArray(d.scopes)||d.scopes.length>100)return null;
 const ids=new Set<string>();const result:ConsentScope[]=[];
 for(const raw of d.scopes){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const row=raw as Record<string,unknown>;
  if(!uuid(row.scopeId)||ids.has(row.scopeId.toLowerCase())||![row.account,row.campaign,row.group,row.product].every(label))return null;
  ids.add(row.scopeId.toLowerCase());
  result.push({scopeId:row.scopeId,account:row.account as string,campaign:row.campaign as string,group:row.group as string,product:row.product as string});
 }
 return result;
}

export async function requestConsentEndpoint(token:string,body:unknown,fetcher:typeof fetch=fetch):Promise<unknown>{
 const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error'});
 if(!response.ok)throw Error('unavailable');
 return await response.json();
}

// Browser visibility is not authorization. This remains OFF unless the build
// flag is explicitly set, and no automatic bidding or bid writer is started.
export function AutobidMemberConsent({enabled=process.env.NEXT_PUBLIC_AUTOBID_LIVE_CONSENT_ENABLED==='true'}:{enabled?:boolean}){
 const [member,setMember]=useState<MemberSession|null>(null),[checking,setChecking]=useState(true);
 const [scopes,setScopes]=useState<{userId:string;accessToken:string;items:ConsentScope[]}|null>(null),[selected,setSelected]=useState('');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const auth=useRef<ReturnType<typeof memberBrowserClient>>(null),generation=useRef(0),current=useRef<MemberSession|null>(null);
 const client=useMemo(()=>({getSession:async()=>{
  const session=(await auth.current?.auth.getSession())?.data.session;
  return session?.access_token&&session.user?.id?{userId:session.user.id,accessToken:session.access_token}:null;
 },send:requestConsentEndpoint}),[]);
 useEffect(()=>{
  if(!enabled){setChecking(false);return;}
  const c=memberBrowserClient();auth.current=c;if(!c){setChecking(false);return;}
  let mounted=true,version=0;
  const apply=(session:{access_token?:string;user?:{id?:string}}|null)=>{
   const next=session?.access_token&&session.user?.id?{userId:session.user.id,accessToken:session.access_token}:null;
   const previous=current.current;
   if(previous?.userId!==next?.userId||previous?.accessToken!==next?.accessToken){generation.current++;current.current=next;setScopes(null);setSelected('');setBusy(false);setMessage('');}
   setMember(next);setChecking(false);
  };
  const {data:{subscription}}=c.auth.onAuthStateChange((_event,session)=>{version++;if(mounted)apply(session)});
  const initial=version;void c.auth.getSession().then(({data})=>{if(mounted&&initial===version)apply(data.session)}).catch(()=>{if(mounted)setChecking(false)});
  return()=>{mounted=false;generation.current++;current.current=null;auth.current=null;subscription.unsubscribe()};
 },[enabled]);
 async function loadScopes(){
  if(!member||busy)return;
  const seq=++generation.current;setBusy(true);setScopes(null);setSelected('');setMessage('');
  try{
   const response=await sendBoundConsent(client,member.userId,{action:'list'},member.accessToken);
   if(seq!==generation.current)return;
   const items=parseConsentScopes(response.data);if(!items)throw Error('invalid_response');
   setScopes({userId:member.userId,accessToken:response.accessToken,items});
  }catch{if(seq===generation.current)setMessage('대상을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')}
  finally{if(seq===generation.current)setBusy(false)}
 }
 if(!enabled)return null;
 const visible=scopes&&member&&scopes.userId===member.userId&&scopes.accessToken===member.accessToken?scopes.items:null;
 return <>
  <StoreCard><h2>자동입찰 동의</h2><p>관리자가 설정한 상품과 입찰 조건을 확인한 후 동의하거나 철회할 수 있습니다.</p>
   {checking?<p role="status">로그인 상태를 확인하고 있습니다.</p>:!member?<p><Link className="store-text-link" href="/store/login/">로그인 후 이용하기</Link></p>:<>
    <StoreButton disabled={busy} onClick={()=>void loadScopes()}>{busy?'확인 중…':'동의 대상 확인'}</StoreButton>
    {visible?.length===0&&<p>동의할 수 있는 자동입찰 설정이 없습니다.</p>}
    {!!visible?.length&&<label htmlFor="autobid-consent-scope">상품 선택<select id="autobid-consent-scope" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">상품을 선택하세요</option>{visible.map(s=><option key={s.scopeId} value={s.scopeId}>{s.product} · {s.account} · {s.campaign} · {s.group}</option>)}</select></label>}
   </>}
   {message&&<p role="alert">{message}</p>}
  </StoreCard>
  {member&&visible?.some(s=>s.scopeId===selected)&&<AutobidLiveConsentCandidate key={`${member.userId}:${selected}:${member.accessToken}`} enabled userId={member.userId} scopeId={selected} client={client}/>}
 </>;
}
