'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {formatWindowTime,parseWindowTime,validTimeWindows,type TimedBidWindow} from '@/lib/autobid-time-windows-candidate.mjs';
import {StoreButton,StoreCard} from './store-ui';

type Session={userId:string;accessToken:string};
type Product={id:string;account:string;campaign:string;group:string;product:string};
type Rule={revision:number;minBid:number;maxBid:number;maxChange:number;windows:TimedBidWindow[]};
type Result={at:number;currentBid:number|null;proposedBid:number|null;outcome:'calculated'|'blocked'|'uncertain'|'applied';reason:string;afterStop:boolean|null;attemptRuleRevision:number;attemptControlVersion:number;attemptProduct:string;matchesCurrentRule:boolean};
type Dashboard={product:Product;rule:Rule;controlVersion:number;status:'stopped'|'running'|'attention';running:boolean;inFlight:boolean;canStart:boolean;result:Result|null};
type Client={getSession:()=>Promise<Session|null>;request:(token:string,body:unknown)=>Promise<unknown>};
type Row=Omit<TimedBidWindow,'startMinute'|'endMinute'>&{start:string;end:string};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const text=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v);
const bid=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const days=['월','화','수','목','금','토','일'];
const row=(w:TimedBidWindow):Row=>({...w,start:formatWindowTime(w.startMinute),end:formatWindowTime(w.endMinute)});
const windows=(rows:Row[])=>rows.map(({start,end,...rest})=>({...rest,startMinute:parseWindowTime(start)??-1,endMinute:parseWindowTime(end,true)??-1}));

// These are review-only contracts; the server must validate ownership, consent,
// rule version and every execution guard. No endpoint or writer is configured.
export function parseCoreDashboard(input:unknown,expectedId:string):Dashboard|null{
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 const data=input as Record<string,unknown>,p=data.product as Product|null,r=data.rule as Rule|null,x=data.result as Result|null;
 if(data.ok!==true||data.mode!=='review'||data.execution!=='disabled'||!p||p.id!==expectedId||!uuid(p.id)||![p.account,p.campaign,p.group,p.product].every(text)||!r||!revision(r.revision)||!revision(data.controlVersion)||!bid(r.minBid)||!bid(r.maxBid)||r.minBid>r.maxBid||typeof r.maxChange!=='number'||!Number.isSafeInteger(r.maxChange)||r.maxChange<10||r.maxChange>100000||r.maxChange%10!==0||!validTimeWindows(r.windows,r.minBid,r.maxBid)||!['stopped','running','attention'].includes(String(data.status))||typeof data.running!=='boolean'||typeof data.inFlight!=='boolean'||(data.status==='running')!==data.running||(data.inFlight&&data.status==='stopped')||typeof data.testControls!=='boolean'||typeof data.canStart!=='boolean'||(data.canStart&&(!data.testControls||data.status!=='stopped'||data.inFlight)))return null;
 if(x!==null&&(!x||!Number.isSafeInteger(x.at)||x.at<0||x.at>8640000000000000||!(x.currentBid===null||bid(x.currentBid))||!(x.proposedBid===null||bid(x.proposedBid))||!['calculated','blocked','uncertain','applied'].includes(x.outcome)||typeof x.reason!=='string'||x.reason.length>300||!(x.afterStop===null||typeof x.afterStop==='boolean')||!revision(x.attemptRuleRevision)||!revision(x.attemptControlVersion)||!text(x.attemptProduct)||typeof x.matchesCurrentRule!=='boolean'))return null;
 return {product:{id:p.id,account:p.account,campaign:p.campaign,group:p.group,product:p.product},rule:{revision:r.revision,minBid:r.minBid,maxBid:r.maxBid,maxChange:r.maxChange,windows:r.windows.map(w=>({...w}))},controlVersion:data.controlVersion,status:data.status as Dashboard['status'],running:data.running as boolean,inFlight:data.inFlight as boolean,canStart:data.canStart as boolean,result:x===null?null:{...x}};
}
export function coreMutationRequest(action:'save'|'start'|'stop',productId:string,operationId:string,dashboard:Dashboard,nextRule?:Rule){
 if(action==='stop')return {action,productId,operationId};
 return {action,productId,operationId,expectedRevision:dashboard.rule.revision,...(action==='start'?{expectedControlVersion:dashboard.controlVersion}:{}),...(nextRule?{rule:nextRule}:{})};
}
export async function coreBoundRequest(client:Client,expectedUser:string,body:unknown,expectedToken?:string){
 const before=await client.getSession();
 if(!before?.accessToken||before.userId!==expectedUser||(expectedToken&&before.accessToken!==expectedToken))throw Error('session_changed');
 const data=await client.request(before.accessToken,body),after=await client.getSession();
 if(after?.userId!==expectedUser||after.accessToken!==before.accessToken)throw Error('session_changed');
 return {data,accessToken:before.accessToken};
}
export function validCoreRule(rule:Rule){return revision(rule.revision)&&bid(rule.minBid)&&bid(rule.maxBid)&&rule.minBid<=rule.maxBid&&Number.isSafeInteger(rule.maxChange)&&rule.maxChange>=10&&rule.maxChange<=100000&&rule.maxChange%10===0&&validTimeWindows(rule.windows,rule.minBid,rule.maxBid)}
const won=(v:number|null)=>v===null?'확인 불가':`${v.toLocaleString('ko-KR')}원`;
const outcomeText={calculated:'계산 완료',blocked:'변경 차단',uncertain:'결과 확인 필요',applied:'변경 결과 기록됨'} as const;

// Disabled and unmounted unless explicitly supplied a trusted test adapter.
// It only accepts review responses with execution disabled.
export function AutobidCoreConsole({enabled=false,userId,products,client}:{enabled?:boolean;userId:string;products:Product[];client:Client}){
 const [selected,setSelected]=useState(''),[loaded,setLoaded]=useState<{userId:string;token:string;dashboard:Dashboard}|null>(null);
 const [rows,setRows]=useState<Row[]>([]),[minBid,setMinBid]=useState('50'),[maxBid,setMaxBid]=useState('1000'),[maxChange,setMaxChange]=useState('10');
 const [busy,setBusy]=useState(false),[stopping,setStopping]=useState(false),[notice,setNotice]=useState('');
 const pending=useRef(false),stopPending=useRef(false),generation=useRef(0),identity=useRef({userId,selected});
 if(identity.current.userId!==userId||identity.current.selected!==selected){identity.current={userId,selected};generation.current++}
 const dashboard=loaded?.userId===userId&&loaded.dashboard.product.id===selected?loaded.dashboard:null;
 useEffect(()=>{setLoaded(null);setRows([]);setNotice('');setBusy(false);return()=>{generation.current++}},[userId,selected]);
 if(!enabled)return null;
 async function request(body:unknown,token?:string){return coreBoundRequest(client,userId,body,token)}
 async function load(){
  if(pending.current||!uuid(selected))return;const seq=++generation.current;pending.current=true;setBusy(true);setLoaded(null);
  try{const response=await request({action:'view',productId:selected});if(seq!==generation.current)return;const value=parseCoreDashboard(response.data,selected);if(!value)throw Error('invalid_response');setLoaded({userId,token:response.accessToken,dashboard:value});setRows(value.rule.windows.map(row));setMinBid(String(value.rule.minBid));setMaxBid(String(value.rule.maxBid));setMaxChange(String(value.rule.maxChange));setNotice('최신 설정과 결과를 불러왔습니다.');}
  catch{if(seq===generation.current)setNotice('설정과 결과를 확인하지 못했습니다. 다시 조회해 주세요.')}finally{pending.current=false;if(seq===generation.current)setBusy(false)}
 }
 async function mutate(action:'save'|'start',nextRule?:Rule){
  if(!loaded||!dashboard||pending.current||stopPending.current)return;
  const seq=++generation.current;pending.current=true;setBusy(true);
  try{const response=await request(coreMutationRequest(action,selected,crypto.randomUUID(),dashboard,nextRule),loaded.token);if(seq!==generation.current)return;const result=response.data as Record<string,unknown>|null;if(!result||result.ok!==true||result.mode!=='review'||result.execution!=='disabled')throw Error('invalid_response');setLoaded(null);setNotice(action==='save'?'설정 요청을 처리했습니다. 최신 설정을 다시 확인해 주세요.':'시작 요청을 처리했습니다. 현재 상태를 다시 확인해 주세요.');}
  catch{if(seq===generation.current){setLoaded(null);setNotice('요청 결과를 확인하지 못했습니다. 다시 요청하기 전에 현재 상태를 확인해 주세요.')}}finally{pending.current=false;if(seq===generation.current)setBusy(false)}
 }
 async function stop(){
  if(stopPending.current||!uuid(selected)||!userId)return;
  const seq=++generation.current;stopPending.current=true;setStopping(true);setBusy(true);
  try{const response=await request({action:'stop',productId:selected,operationId:crypto.randomUUID()});if(seq!==generation.current)return;const result=response.data as Record<string,unknown>|null;if(!result||result.ok!==true||result.mode!=='review'||result.execution!=='disabled'||typeof result.inFlight!=='boolean')throw Error('invalid_response');setLoaded(null);setNotice(result.inFlight?'중지 요청을 처리했습니다. 전송 중인 요청이 완료될 수 있으니 결과를 다시 확인해 주세요.':'중지 요청을 처리했습니다. 현재 확인된 전송 중인 요청은 없습니다. 상태를 다시 확인해 주세요.');}
  catch{if(seq===generation.current){setLoaded(null);setNotice('중지 여부와 전송 중인 요청을 확인하지 못했습니다. 현재 상태를 다시 확인해 주세요.')}}finally{stopPending.current=false;setStopping(false);if(seq===generation.current)setBusy(false)}
 }
 function save(event:FormEvent){event.preventDefault();if(!dashboard)return;const next={revision:dashboard.rule.revision,minBid:Number(minBid),maxBid:Number(maxBid),maxChange:Number(maxChange),windows:windows(rows)};if(!validCoreRule(next)){setNotice('시간 구간과 목표 순위, 입찰 한도를 확인해 주세요.');return}void mutate('save',next)}
 const eligible=products.filter(p=>uuid(p.id)&&[p.account,p.campaign,p.group,p.product].every(text));
 return <div className="space-y-6"><StoreCard><h2>상품별 자동입찰 검토</h2><p>검토용 화면입니다. 실제 입찰 요청은 연결되어 있지 않습니다. 시작은 격리 시험용입니다.</p><label>상품 <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setLoaded(null)}}><option value="">상품을 선택하세요</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.product} · {p.account} · {p.campaign} · {p.group}</option>)}</select></label> <StoreButton type="button" disabled={busy||!selected} onClick={()=>void load()}>설정과 결과 확인</StoreButton>{' '}<StoreButton type="button" disabled={stopping||!uuid(selected)||!userId} onClick={()=>void stop()}>중지 요청</StoreButton></StoreCard>
 {dashboard&&<><StoreCard><h2>시간대와 입찰 한도</h2><p>한국 시간 기준입니다. 설정하지 않은 시간에는 조정하지 않습니다. 최대 입찰가는 일일 광고비 한도가 아닙니다.</p><form onSubmit={save}>
 <label>최소 입찰가 <input type="number" min="50" max="100000" step="10" value={minBid} disabled={busy} onChange={e=>setMinBid(e.target.value)}/></label>{' '}<label>전체 최대 입찰가 <input type="number" min="50" max="100000" step="10" value={maxBid} disabled={busy} onChange={e=>setMaxBid(e.target.value)}/></label>{' '}<label>1회 최대 변경폭 <input type="number" min="10" max="100000" step="10" value={maxChange} disabled={busy} onChange={e=>setMaxChange(e.target.value)}/></label>
 {rows.map((item,i)=><fieldset key={i} disabled={busy}><legend>시간 구간 {i+1}</legend><label>요일 <select value={item.day} onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,day:Number(e.target.value)}:v))}>{days.map((d,n)=><option key={d} value={n}>{d}</option>)}</select></label>{' '}<label>시작 <input value={item.start} placeholder="09:00" onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,start:e.target.value}:v))}/></label>{' '}<label>종료 <input value={item.end} placeholder="18:00" onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,end:e.target.value}:v))}/></label>{' '}<label>PC 목표 <select value={item.pcRank} onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,pcRank:Number(e.target.value)}:v))}>{[1,2,3].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>{' '}<label>모바일 목표 <select value={item.mobileRank} onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,mobileRank:Number(e.target.value)}:v))}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>{' '}<label>구간 최대 입찰가 <input type="number" min="50" max="100000" step="10" value={item.maxBid} onChange={e=>setRows(a=>a.map((v,j)=>j===i?{...v,maxBid:Number(e.target.value)}:v))}/></label>{' '}<StoreButton type="button" aria-label={`구간 ${i+1} 삭제`} onClick={()=>setRows(a=>a.filter((_,j)=>j!==i))}>삭제</StoreButton></fieldset>)}
 <div><StoreButton type="button" disabled={busy||rows.length>=42} onClick={()=>setRows(a=>[...a,{day:0,start:'09:00',end:'18:00',pcRank:1,mobileRank:1,maxBid:Number(maxBid)}])}>시간 구간 추가</StoreButton>{' '}<StoreButton type="submit" disabled={busy}>설정 저장</StoreButton></div></form></StoreCard>
 <StoreCard><h2>실행 상태</h2><p>{dashboard.status==='running'?'실행 중':dashboard.status==='attention'?'확인 필요':'중지됨'}</p>{dashboard.inFlight&&<p>진행 중이거나 결과 확인이 필요한 요청이 있습니다.</p>}<p>목표 순위는 추정값을 이용하며 실제 순위나 노출을 보장하지 않습니다. 중지 요청 전에 전송된 요청은 완료될 수 있습니다.</p><StoreButton type="button" disabled={busy||dashboard.status!=='stopped'||!dashboard.canStart} onClick={()=>void mutate('start')}>시작</StoreButton></StoreCard>
 <StoreCard><h2>최근 판단 결과</h2>{dashboard.result?<><p>{new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(dashboard.result.at))} · {outcomeText[dashboard.result.outcome]}</p>{!dashboard.result.matchesCurrentRule&&<p>이 결과는 이전 설정 또는 다른 상품의 기록입니다: {dashboard.result.attemptProduct}</p>}{dashboard.result.afterStop===true&&<p>중지 이후 완료된 결과입니다.</p>}{dashboard.result.afterStop===null&&<p>중지 후 완료 여부를 확인 중입니다.</p>}<p>기존 {won(dashboard.result.currentBid)} → 제안 {won(dashboard.result.proposedBid)}</p>{dashboard.result.reason&&<p>{dashboard.result.reason}</p>}</>:<p>기록된 결과가 없습니다.</p>}</StoreCard></>}
 <p role="status">{notice}</p></div>;
}
