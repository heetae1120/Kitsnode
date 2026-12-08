'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {loadedAdvertiserRequest, type AdvertiserRequestInput} from '@/lib/advertiser-request';
import {validTimeWindows, parseWindowTime, formatWindowTime} from '@/lib/autobid-time-windows-candidate.mjs';
import {storedRequestForm,requestFormMatchesTarget,type AdvertiserRequestForm} from '@/lib/advertiser-request-form.mjs';

export type ProductWindow={day:number;startMinute:number;endMinute:number;pcRank:number;mobileRank:number;maxBid:number};
export type ProductSettings={minBid:number;maxBid:number;maxChange:number;dailyBudget:number|null;windows:ProductWindow[]};
type Identity={actorId:string;sessionId:string;connectionId:string;contextId:string};
type RequestView={status:'loading'|'unavailable'}|({status:'ready';preferences:unknown|null}&Identity);
type SettingsView={status:'loading'|'unavailable'}|({status:'ready';productId:string;loadId:string;revision:number;settings:unknown|null}&Identity);
type Save=(request:{connectionId:string;productId:string;operationId:string;expectedRevision:number;settings:ProductSettings})=>Promise<{status:'saved';revision:number}|{status:'conflict'|'unavailable'}>;
type Props=Identity&{enabled?:boolean;showAdvertiserRequests?:boolean;productId:string;productName:string;campaignId?:string;campaignName?:string;groupId?:string;groupName?:string;requestView:RequestView;settingsView:SettingsView;save?:Save};
type Row={day:number;start:string;end:string;pcRank:number;mobileRank:number;maxBid:string};
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const product=(x:unknown):x is string=>typeof x==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x);
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=120&&!/[\u0000-\u001f\u007f]/.test(x);
const revision=(x:unknown):x is number=>Number.isSafeInteger(x)&&typeof x==='number'&&x>=0;
const integer=(x:unknown,min:number,max:number,step:number):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max&&x%step===0;
const exact=(value:unknown,keys:string[]):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const same=(view:Identity,props:Identity)=>view.actorId===props.actorId&&view.sessionId===props.sessionId&&view.connectionId===props.connectionId&&view.contextId===props.contextId;
const labels=['월','화','수','목','금','토','일'];
export function validProductSettings(value:unknown):value is ProductSettings{
 if(!exact(value,['minBid','maxBid','maxChange','dailyBudget','windows']))return false;
 const {minBid,maxBid,maxChange,dailyBudget,windows}=value;
 return integer(minBid,50,100000,10)&&integer(maxBid,50,100000,10)&&minBid<=maxBid&&integer(maxChange,10,100000,10)&&(dailyBudget===null||integer(dailyBudget,0,1000000000,1))&&validTimeWindows(windows,minBid,maxBid);
}
const amount=(s:string,allowBlank=false):number|null|undefined=>{if(s===''&&allowBlank)return null;if(!/^(0|[1-9]\d{0,9})$/.test(s))return undefined;const n=Number(s);return Number.isSafeInteger(n)?n:undefined};
const won=(n:number|null)=>n===null?'미제공':`${new Intl.NumberFormat('ko-KR').format(n)}원`;
const inputRow=(w:ProductWindow):Row=>({day:w.day,start:formatWindowTime(w.startMinute),end:formatWindowTime(w.endMinute),pcRank:w.pcRank,mobileRank:w.mobileRank,maxBid:String(w.maxBid)});

/**
 * The host must authenticate and freshly authorize both snapshots for this
 * actor, session, connection and product. Matching IDs/context are not proof of
 * current permission: invalidate BOTH snapshots and issue a new contextId on
 * session/token change, disconnect, revocation or uncertain refresh. Never keep
 * displaying an older request snapshot after authorization has become unknown.
 * The host must also package autobid-product-settings-panel.css as a trusted
 * same-origin external stylesheet; no inline styles or CSP relaxation required.
 */
export function AutobidProductSettingsPanel({enabled=false,...props}:Props){
 if(!enabled||![props.actorId,props.sessionId,props.connectionId,props.contextId].every(uuid)||!product(props.productId)||!text(props.productName))return null;
 const view=props.settingsView;
 if(!view||view.status==='loading')return <p role="status">상품 설정을 불러오는 중입니다.</p>;
 if(view.status!=='ready'||!same(view,props)||view.productId!==props.productId||!uuid(view.loadId)||!revision(view.revision))return <p role="status">상품 설정을 확인하지 못했습니다. 다시 불러와 주세요.</p>;
 const initial=view.settings;
 if(initial===null){if(view.revision!==0)return <p role="status">상품 설정을 확인하지 못했습니다. 다시 불러와 주세요.</p>;}
 else if(view.revision===0||!validProductSettings(initial))return <p role="status">상품 설정을 확인하지 못했습니다. 다시 불러와 주세요.</p>;
 const request=props.requestView;
 const bound=request?.status==='ready'&&same(request,props);
 const requested=bound&&request.preferences!==null?loadedAdvertiserRequest(request.preferences):null;
 const requestKnown=props.showAdvertiserRequests===false||bound&&(request.preferences===null||requested!==null);
 const form=bound&&request.preferences!==null?storedRequestForm(request.preferences):null;
 const matches=requestFormMatchesTarget(form,props);
 return <Editor key={`${props.actorId}:${props.sessionId}:${props.connectionId}:${props.contextId}:${props.productId}:${view.revision}:${view.loadId}`} connectionId={props.connectionId} productId={props.productId} productName={props.productName} initial={initial} revision={view.revision} showAdvertiserRequests={props.showAdvertiserRequests!==false} requested={requested} requestKnown={requestKnown} requestForm={form} targetMatches={matches} save={props.save}/>;
}

function Editor({connectionId,productId,productName,initial,revision:initialRevision,showAdvertiserRequests,requested,requestKnown,requestForm,targetMatches,save}:{connectionId:string;productId:string;productName:string;initial:ProductSettings|null;revision:number;showAdvertiserRequests:boolean;requested:AdvertiserRequestInput|null;requestKnown:boolean;requestForm:AdvertiserRequestForm|null;targetMatches:boolean;save?:Save}){
 const [minBid,setMinBid]=useState(initial?String(initial.minBid):'');
 const [maxBid,setMaxBid]=useState(initial?String(initial.maxBid):'');
 const [maxChange,setMaxChange]=useState(initial?String(initial.maxChange):'');
 const [dailyBudget,setDailyBudget]=useState(initial?.dailyBudget==null?'':String(initial.dailyBudget));
 const [rows,setRows]=useState<Row[]>(initial?initial.windows.map(inputRow):[]);
 const [busy,setBusy]=useState(false),[needsReload,setNeedsReload]=useState(false),[message,setMessage]=useState('');
 const active=useRef(true),pending=useRef(false);
 const [requestConfirmed,setRequestConfirmed]=useState(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 const disabled=busy||needsReload||!save||!requestKnown||initialRevision===Number.MAX_SAFE_INTEGER;
 const edit=(index:number,patch:Partial<Row>)=>setRows(current=>current.map((row,i)=>i===index?{...row,...patch}:row));
 function applyRequested(){
  if(disabled||!requested||!requestForm||!targetMatches||!requestConfirmed)return;
  const {pcRank,mobileRank}=requestForm.goal;
  if(pcRank===null||mobileRank===null){setMessage('요청서의 목표 순위를 먼저 확인해 주세요.');return;}
  setMinBid(requested.minBid);setMaxBid(requested.maxBid);setDailyBudget(requested.dailyBudget);
  setRows(requested.days.map(day=>({day,start:requested.start,end:requested.end,pcRank,mobileRank,maxBid:requested.maxBid})));
  setRequestConfirmed(false);setMessage('요청 조건을 편집 초안에 적용했습니다. 1회 최대 변경폭과 금액을 확인한 뒤 별도로 저장해 주세요.');
 }
 async function submit(event:FormEvent){
  event.preventDefault();if(disabled||pending.current||!save)return;
  const min=amount(minBid),max=amount(maxBid),change=amount(maxChange),budget=amount(dailyBudget,true);
  const windows=rows.map(w=>({day:w.day,startMinute:parseWindowTime(w.start),endMinute:parseWindowTime(w.end,true),pcRank:w.pcRank,mobileRank:w.mobileRank,maxBid:amount(w.maxBid)}));
  const settings={minBid:min,maxBid:max,maxChange:change,dailyBudget:budget,windows};
  if(!validProductSettings(settings)){setMessage('시간 구간, 목표 순위와 입찰 금액을 확인해 주세요.');return}
  if(!globalThis.crypto?.randomUUID){setMessage('저장 요청을 준비하지 못했습니다.');return}
  pending.current=true;setBusy(true);setMessage('');
  try{const result=await save({connectionId,productId,operationId:globalThis.crypto.randomUUID(),expectedRevision:initialRevision,settings});if(!active.current)return;setNeedsReload(true);
   if(result?.status==='saved'&&result.revision===initialRevision+1)setMessage('설정 초안을 저장했습니다. 최신 내용을 다시 불러와 주세요.');
   else if(result?.status==='conflict')setMessage('설정이 변경되었습니다. 최신 내용을 다시 불러와 주세요.');
   else setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.');
  }catch{if(active.current){setNeedsReload(true);setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.')}}finally{if(active.current){pending.current=false;setBusy(false)}}
 }
 return <section aria-label="상품별 자동입찰 설정">
  <h2>상품별 자동입찰 설정</h2><p>{productName}</p><p>설정 초안입니다. 저장해도 자동입찰은 시작되지 않습니다.</p>
  <div className="autobid-product-settings__comparison">
   {showAdvertiserRequests&&<section aria-label="광고주가 요청한 조건"><h3>광고주 요청사항</h3>{!requestKnown?<p>요청사항을 확인하지 못했습니다. 다시 불러와 주세요.</p>:requested?<dl><div><dt>운영 요일</dt><dd>{requested.days.map(day=>labels[day]).join(', ')}</dd></div><div><dt>운영 시간</dt><dd>{requested.start}~{requested.end} (한국 시간)</dd></div><div><dt>요청 최소 입찰가</dt><dd>{won(requested.minBid===''?null:Number(requested.minBid))}</dd></div><div><dt>요청 최대 입찰가</dt><dd>{won(requested.maxBid===''?null:Number(requested.maxBid))}</dd></div><div><dt>요청 일일 예산</dt><dd>{won(requested.dailyBudget===''?null:Number(requested.dailyBudget))}</dd></div>{(requestForm?.preferences.notes??requested.notes)&&<div><dt>추가 요청</dt><dd>{requestForm?.preferences.notes??requested.notes}</dd></div>}</dl>:<p>저장된 요청사항이 없습니다.</p>}</section>}
   <section aria-label="관리자 설정 초안"><h3>관리자 설정 초안</h3><p>{initial?'저장된 초안을 불러왔습니다.':'저장된 설정 초안이 없습니다.'}</p>{!save&&<p>설정 저장소가 아직 연결되지 않았습니다.</p>}
   {showAdvertiserRequests&&requestForm&&<section aria-label="광고주 요청 조건 적용"><p>요청 캠페인: {requestForm.target.campaign.name} · 그룹: {requestForm.target.group.name} · 상품: {requestForm.target.product.name}</p>{!targetMatches?<p role="alert">요청서 대상과 현재 캠페인·광고그룹·상품이 일치하지 않아 적용할 수 없습니다.</p>:requestForm.goal.pcRank===null||requestForm.goal.mobileRank===null?<p>요청서의 PC·모바일 목표 순위를 먼저 확인해 주세요.</p>:<><label><input type="checkbox" disabled={disabled} checked={requestConfirmed} onChange={event=>setRequestConfirmed(event.target.checked)}/>현재 상품의 조건으로 사용할 요청서임을 확인했습니다.</label><button type="button" disabled={disabled||!requestConfirmed} onClick={applyRequested}>요청 조건을 초안에 적용</button></>}</section>}
   <form onSubmit={submit}><label>최소 CPC (원)<input type="number" min="50" max="100000" step="10" value={minBid} disabled={disabled} onChange={e=>setMinBid(e.target.value)}/></label><label>최대 CPC (원)<input type="number" min="50" max="100000" step="10" value={maxBid} disabled={disabled} onChange={e=>setMaxBid(e.target.value)}/></label><label>1회 최대 변경폭 (원)<input type="number" min="10" max="100000" step="10" value={maxChange} disabled={disabled} onChange={e=>setMaxChange(e.target.value)}/></label><label>일일 예산 참고값 (원)<input type="number" min="0" max="1000000000" step="1" value={dailyBudget} disabled={disabled} onChange={e=>setDailyBudget(e.target.value)}/></label><p>일일 예산은 참고값입니다. 집행 제한이나 경고에는 아직 연결되지 않았습니다.</p>
   {rows.map((row,index)=><fieldset key={index} disabled={disabled}><legend>운영 시간 {index+1}</legend><label>요일<select value={row.day} onChange={e=>edit(index,{day:Number(e.target.value)})}>{labels.map((label,day)=><option key={label} value={day}>{label}</option>)}</select></label><label>시작<input value={row.start} placeholder="09:00" onChange={e=>edit(index,{start:e.target.value})}/></label><label>종료<input value={row.end} placeholder="18:00 또는 24:00" onChange={e=>edit(index,{end:e.target.value})}/></label><label>PC 목표 순위<select value={row.pcRank} onChange={e=>edit(index,{pcRank:Number(e.target.value)})}>{[1,2,3].map(n=><option key={n} value={n}>{n}위</option>)}</select></label><label>모바일 목표 순위<select value={row.mobileRank} onChange={e=>edit(index,{mobileRank:Number(e.target.value)})}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}위</option>)}</select></label><label>시간대 최대 CPC (원)<input type="number" min="50" max="100000" step="10" value={row.maxBid} onChange={e=>edit(index,{maxBid:e.target.value})}/></label><button type="button" onClick={()=>setRows(current=>current.filter((_,i)=>i!==index))}>시간 구간 {index+1} 삭제</button></fieldset>)}
   <button type="button" disabled={disabled||rows.length>=42} onClick={()=>setRows(current=>[...current,{day:0,start:'09:00',end:'18:00',pcRank:1,mobileRank:1,maxBid:''}])}>시간 구간 추가</button><button type="submit" disabled={disabled}>{busy?'저장 중…':'설정 초안 저장'}</button></form></section>
  </div><p>최대 CPC는 클릭당 입찰가 상한이며 일일 광고비 한도가 아닙니다. 목표 순위는 보장되지 않습니다.</p><p role="status">{message}</p>
 </section>;
}
