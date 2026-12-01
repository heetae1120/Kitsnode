'use client';

import {useEffect,useRef,useState} from 'react';
import {validTimeWindows,formatWindowTime,type TimedBidWindow} from '@/lib/autobid-time-windows-candidate.mjs';
import {StoreButton,StoreCard} from './store-ui';

type Session={userId:string;accessToken:string};
type Terms={scopeId:string;revision:number;account:string;campaign:string;group:string;product:string;minBid:number;maxBid:number;maxChange:number;windows:TimedBidWindow[]};
type Policy={version:string;hash:string;text:string};
type View={terms:Terms;policy:Policy};
type Client={getSession:()=>Promise<Session|null>;send:(token:string,body:unknown)=>Promise<unknown>};
const name=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v);
const bid=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);

// The client is injected: this review component has no production endpoint.
// A token refresh or account change invalidates a response and its draft.
export async function sendBoundConsent(client:Client,expectedUser:string,body:unknown,expectedToken?:string):Promise<{data:unknown;accessToken:string}>{
 const before=await client.getSession();
 if(!before?.accessToken||before.userId!==expectedUser||(expectedToken&&before.accessToken!==expectedToken))throw Error('session_changed');
 const data=await client.send(before.accessToken,body);
 const after=await client.getSession();
 if(after?.userId!==expectedUser||after.accessToken!==before.accessToken)throw Error('session_changed');
 return {data,accessToken:before.accessToken};
}
export function parseConsentView(value:unknown,scopeId:string):View|null{
 if(!value||typeof value!=='object')return null;
 const d=value as Record<string,unknown>,t=d.terms as Record<string,unknown>|null,p=d.policy as Record<string,unknown>|null;
 if(d.ok!==true||d.mode!=='draft_only'||d.execution!=='disabled'||!t||!p||t.scopeId!==scopeId||!uuid(t.scopeId)||!Number.isSafeInteger(t.revision)||Number(t.revision)<0||![t.account,t.campaign,t.group,t.product].every(name)||!bid(t.minBid)||!bid(t.maxBid)||t.minBid>t.maxBid||typeof t.maxChange!=='number'||!Number.isSafeInteger(t.maxChange)||t.maxChange<10||t.maxChange>100000||t.maxChange%10!==0||!validTimeWindows(t.windows,t.minBid,t.maxBid)||!name(p.version)||typeof p.hash!=='string'||!/^[0-9a-f]{64}$/.test(p.hash)||typeof p.text!=='string'||p.text.length<1||p.text.length>4000)return null;
 return {terms:{scopeId:t.scopeId,revision:Number(t.revision),account:t.account as string,campaign:t.campaign as string,group:t.group as string,product:t.product as string,minBid:t.minBid,maxBid:t.maxBid,maxChange:t.maxChange,windows:t.windows as TimedBidWindow[]},policy:{version:p.version,hash:p.hash,text:p.text}};
}
const success=(v:unknown)=>!!v&&typeof v==='object'&&(v as Record<string,unknown>).ok===true&&(v as Record<string,unknown>).mode==='draft_only'&&(v as Record<string,unknown>).execution==='disabled'&&typeof (v as Record<string,unknown>).replayed==='boolean';
export function consentRequest(action:'accept'|'revoke',scopeId:string,operationId:string,view:View|null){
 if(action==='revoke')return {action,scopeId,operationId,accepted:false};
 if(!view||view.terms.scopeId!==scopeId)throw Error('stale_terms');
 return {action,scopeId,operationId,accepted:true,terms:view.terms,version:view.policy.version,hash:view.policy.hash};
}
const days=['월','화','수','목','금','토','일'];
export function ConsentTerms({view}:{view:View}){
 const {terms:t,policy}=view;
 return <><p>광고계정: {t.account} · 캠페인: {t.campaign} · 그룹: {t.group} · 상품: {t.product}</p><p>최소 입찰가 {t.minBid.toLocaleString('ko-KR')}원 · 최대 {t.maxBid.toLocaleString('ko-KR')}원 · 1회 최대 변경 {t.maxChange.toLocaleString('ko-KR')}원</p><ul>{t.windows.map((w,i)=><li key={i}>{days[w.day]} {formatWindowTime(w.startMinute)}–{formatWindowTime(w.endMinute)} · PC {w.pcRank}위 · 모바일 {w.mobileRank}위 · 최대 {w.maxBid.toLocaleString('ko-KR')}원</li>)}</ul><p>{policy.text}</p></>;
}
// Review-only and unmounted. `enabled` is false by default and server-side
// authorization and atomic terms checking are mandatory independently.
export function AutobidLiveConsentCandidate({enabled=false,userId,scopeId,client}:{enabled?:boolean;userId:string;scopeId:string;client:Client}){
 const [loaded,setLoaded]=useState<{userId:string;accessToken:string;view:View}|null>(null),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const generation=useRef(0),current=useRef({userId,scopeId});
 if(current.current.userId!==userId||current.current.scopeId!==scopeId){current.current={userId,scopeId};generation.current++;}
 const view=loaded?.userId===userId&&loaded.view.terms.scopeId===scopeId?loaded.view:null;
 useEffect(()=>{setLoaded(null);setChecked(false);setNotice('');setBusy(false);return()=>{generation.current++}},[userId,scopeId,enabled]);
 if(!enabled)return null;
 async function load(){
  const seq=++generation.current;setBusy(true);setLoaded(null);setChecked(false);
  try{const result=await sendBoundConsent(client,userId,{action:'view',scopeId});if(seq!==generation.current)return;const next=parseConsentView(result.data,scopeId);if(!next)throw Error('invalid_response');setLoaded({userId,accessToken:result.accessToken,view:next});setNotice('조건을 확인해 주세요.');}
  catch{if(seq===generation.current){setLoaded(null);setNotice('조건을 확인하지 못했습니다. 다시 불러와 주세요.')}}finally{if(seq===generation.current)setBusy(false)}
 }
 async function change(action:'accept'|'revoke'){
  if(busy||(action==='accept'&&(!view||!checked)))return;
  const seq=++generation.current;setBusy(true);
  try{const body=consentRequest(action,scopeId,crypto.randomUUID(),view);
   const result=await sendBoundConsent(client,userId,body,action==='accept'?loaded?.accessToken:undefined);if(seq!==generation.current)return;if(!success(result.data))throw Error('invalid_response');setLoaded(null);setChecked(false);setNotice('요청을 처리했습니다. 현재 상태는 다시 확인해 주세요.');
  }catch{if(seq===generation.current){setLoaded(null);setChecked(false);setNotice('요청 결과를 확인하지 못했습니다. 조건과 상태를 다시 확인해 주세요.')}}finally{if(seq===generation.current)setBusy(false)}
 }
 return <StoreCard><h2>자동입찰 동의 검토</h2><p>검토용 초안입니다. 이 화면은 실제 입찰을 시작하지 않습니다.</p><StoreButton disabled={busy} onClick={()=>void load()}>조건 불러오기</StoreButton>
 {view&&<><ConsentTerms view={view}/><label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/> 위 조건과 동의 내용을 확인했습니다.</label><div><StoreButton disabled={busy||!checked} onClick={()=>void change('accept')}>동의하기</StoreButton></div></>}
 <p>조건을 불러오지 못한 경우에도 동의 철회를 요청할 수 있습니다.</p><StoreButton disabled={busy||!uuid(scopeId)||!userId} onClick={()=>void change('revoke')}>동의 철회 요청</StoreButton>
 <p role="status">{notice}</p></StoreCard>;
}
