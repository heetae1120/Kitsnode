import {useProfileRegistrations,registrationKey,withRegistrationTime} from './profile-registration';
import type {AdvertisingScheduleApi} from './profile-execution-panel';
import {useEffect,useRef,useState} from 'react';
import {ScheduleWeekEditor} from './schedule-week-editor';
import {validProductSettings,type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';
import type {AdvertisingProfilesApi} from './saved-advertising-profiles';
import type {PortfolioApi} from './registered-products';
import {KeywordOperations} from './keyword-operations';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from './group-advertising-panel';

type Profile={id:string;revision:number;name:string;campaignId:string;groupId:string;productId:string;settings:ProductSettings;representativeKeyword:string|null;searchSurface:string;device:string;schedule:{mode:string;startDate:string|null;endDate:string|null;endAction:string};selected:boolean};
type Account={scopeId:string;name:string};
export type CalendarProfileTarget={connectionId:string;campaignId:string;groupId:string;productId:string;profileId?:string;productName?:string;campaignName?:string;groupName?:string};
type Entry={account:Account;profile:Profile;campaignName:string|null;groupName:string|null;productName:string|null};
type Props={initialMode?:'week'|'month';active?:boolean;boardLayout?:boolean;historyOnly?:boolean;crossExclusions?:CrossExclusionApi;groupAdvertising?:GroupAdvertisingApi;onNewReservation?:()=>void;onOpenHistory?:()=>void;identity:{actorId:string;sessionId:string};accounts:Account[];api?:AdvertisingProfilesApi;portfolio?:PortfolioApi;advertisingSchedule?:AdvertisingScheduleApi;selectedConnectionId?:string;onOpenProfile?:(target:CalendarProfileTarget)=>void;onOpenReport?:(target:CalendarProfileTarget)=>void};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const clock=(n:number)=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
const days=['월','화','수','목','금','토','일'];
const kstDay=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const target=(e:Entry):CalendarProfileTarget=>({connectionId:e.account.scopeId,campaignId:e.profile.campaignId,groupId:e.profile.groupId,productId:e.profile.productId,profileId:e.profile.id,productName:e.productName??e.profile.name,...(e.campaignName?{campaignName:e.campaignName}:{}),...(e.groupName?{groupName:e.groupName}:{})});
const registrationTarget=(e:Entry)=>({connectionId:e.account.scopeId,campaignId:e.profile.campaignId,groupId:e.profile.groupId,productId:e.profile.productId,profileId:e.profile.id,revision:e.profile.revision});
const name=(value:unknown,id:string):string|null=>typeof value==='string'&&value.trim()&&value.trim()!==id&&!/[\u0000-\u001f\u007f]/.test(value)&&!(/^(?:(?:광고주|업체|계정)\s*)?[#:\s-]*\d+$/.test(value.trim())||/^(?:grp|cmp|nad)-[A-Za-z0-9-]+$/.test(value.trim()))?value.trim().slice(0,160):null;
const company=(a:Account)=>name(a.name,a.scopeId)??'업체 이름 확인 필요';
const scopeKey=(campaignId:string,groupId:string,productId:string)=>JSON.stringify([campaignId,groupId,productId]);
const productKey=(scope:CalendarProfileTarget)=>JSON.stringify([scope.connectionId,scope.campaignId,scope.groupId,scope.productId]);
function weekDates(date:string){const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return days.map((_,i)=>{const a=new Date(d);a.setUTCDate(a.getUTCDate()+i);return a.toISOString().slice(0,10);});}
const dayMs=86400000;
const dateAt=(base:number,index:number)=>new Date(base+index*dayMs).toISOString().slice(0,10);
function weekBars(profile:Profile,dates:string[]){
 const base=Date.parse(dates[0]+'T00:00:00Z'), spans:{start:number;end:number}[]=[];
 for(let day=-1;day<=7;day++){
  const date=dateAt(base,day);
  if(profile.schedule.mode==='dated'&&(date<(profile.schedule.startDate??'')||date>(profile.schedule.endDate??'')))continue;
  for(const w of profile.settings.windows){
   if(w.day!==(day+7)%7)continue;
   spans.push({start:day*1440+w.startMinute,end:day*1440+w.endMinute});
  }
 }
 spans.sort((a,b)=>a.start-b.start);
 const merged:{start:number;end:number}[]=[];
 for(const span of spans){
  const previous=merged.at(-1);
  if(previous&&previous.end===span.start&&span.start%1440===0)previous.end=span.end;
  else merged.push(span);
 }
 const lastInLane:number[]=[];
 return merged.filter(({start,end})=>end>0&&start<10080).map(span=>{
  const firstDay=Math.floor(span.start/1440),lastDay=Math.floor((span.end-1)/1440);
  const left=Math.max(firstDay,0),right=Math.min(lastDay,6);
  let lane=lastInLane.findIndex(end=>end<left);
  if(lane<0)lane=lastInLane.length;
  lastInLane[lane]=right;
  const startMinute=span.start-firstDay*1440,endMinute=span.end-lastDay*1440;
  const endDayLabel=firstDay===lastDay?'':lastDay===firstDay+1?'다음 날 ':dateAt(base,lastDay).slice(5)+' ';
  return {key:span.start,label:`${clock(startMinute)} → ${endDayLabel}${clock(endMinute)}`,start:span.start,end:span.end,left,right,lane,overnight:firstDay!==lastDay};
 });
}
const boardStates=[['all','전체'],['waiting','예약'],['running','진행'],['closed','종료·중지']] as const;
export function OperationsCalendar({initialMode,identity,accounts,api,portfolio,advertisingSchedule,selectedConnectionId,onOpenProfile,onOpenReport,onNewReservation,onOpenHistory,crossExclusions,groupAdvertising,boardLayout=false,historyOnly=false,active=true}:Props){
 const [entries,setEntries]=useState<Entry[]>([]),[failures,setFailures]=useState<Account[]>([]),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[groupFilter,setGroupFilter]=useState(''),[date,setDate]=useState(kstDay),[selectedOnly,setSelectedOnly]=useState(true),[showSaved,setShowSaved]=useState(true),[editing,setEditing]=useState<Entry|null>(null),[draft,setDraft]=useState<ProductSettings|null>(null),[saving,setSaving]=useState(false),[editorPending,setEditorPending]=useState(false),[message,setMessage]=useState(''),[boardFilter,setBoardFilter]=useState<'all'|'waiting'|'running'|'closed'>('all'),[lastSaved,setLastSaved]=useState<{context:string;entry:Entry}|null>(null);
 const [filterSelection,setFilterSelection]=useState({advertiser:selectedConnectionId,value:selectedConnectionId??''});
 const filter=filterSelection.advertiser===selectedConnectionId?filterSelection.value:selectedConnectionId??'';
 const [selectedBoard,setSelectedBoard]=useState<{key:string;date:string;span:number|null}|null>(null),[calendarMode,setCalendarMode]=useState<'week'|'month'>(initialMode??'week');
 const [boardProduct,setBoardProduct]=useState('');
 const [portfolioProducts,setPortfolioProducts]=useState<CalendarProfileTarget[]>([]);
 const [portfolioFailures,setPortfolioFailures]=useState<string[]>([]);
 const activeRef=useRef(active);activeRef.current=active;
 const epoch=useRef(0),live=useRef(true),pending=useRef<number|null>(null);const accountKey=JSON.stringify(accounts.map(a=>[a.scopeId,a.name]));
 const context=JSON.stringify([identity.actorId,identity.sessionId,accountKey]),currentContext=useRef(context);currentContext.current=context;
 const [loadedContext,setLoadedContext]=useState(''),[editContext,setEditContext]=useState('');
 const resetBoardProduct=()=>{setBoardProduct('');setSelectedBoard(null);};
 useEffect(()=>{setFilterSelection({advertiser:selectedConnectionId,value:selectedConnectionId??''});setGroupFilter('');resetBoardProduct();},[selectedConnectionId]);
 useEffect(()=>{if(!active){live.current=false;epoch.current++;pending.current=null;setSaving(false);setBusy(false);return;}live.current=true;const ticket=++epoch.current;pending.current=null;setSaving(false);setEntries([]);setPortfolioProducts([]);setPortfolioFailures([]);setEditing(null);setDraft(null);setFailures([]);setMessage('');if(!api){setBusy(false);return;}setBusy(true);
  void (async()=>{const rows:Entry[]=[],failed:Account[]=[];const ordered=[...accounts].sort((a,b)=>Number(b.scopeId===selectedConnectionId)-Number(a.scopeId===selectedConnectionId));const batch=portfolio?1:4;const current=()=>live.current&&activeRef.current&&epoch.current===ticket&&currentContext.current===context;for(let offset=0;offset<ordered.length;offset+=batch){const part=ordered.slice(offset,offset+batch);const results=await Promise.allSettled(part.map(async account=>{
   const namesRequest=Promise.resolve().then(()=>portfolio?.list({connectionId:account.scopeId})).catch(()=>null);
   const value=await Promise.resolve().then(()=>api.request({action:'overview',connectionId:account.scopeId})).catch(()=>null);
   const seen=new Set<string>();
   const validOverview=object(value)&&value.status==='ready'&&value.actorId===identity.actorId&&value.sessionId===identity.sessionId&&value.connectionId===account.scopeId&&Array.isArray(value.items)&&value.items.length<=500&&value.items.every(p=>{
    if(!object(p)||typeof p.id!=='string'||seen.has(p.id)||!Number.isSafeInteger(p.revision)||typeof p.name!=='string'||!validProductSettings(p.settings)||!['campaignId','groupId','productId'].every(k=>typeof p[k]==='string')||typeof p.selected!=='boolean'||!object(p.schedule))return false;
    seen.add(p.id);return true;
   });
   const profiles=validOverview?value.items as Profile[]:[];
   if(portfolio&&current()&&offset===0&&validOverview){setEntries(profiles.map(profile=>({account,profile,campaignName:null,groupName:null,productName:null})));setLoadedContext(context);setBusy(false);}
   const v=await namesRequest;
   const portfolioItems=object(v)&&v.status==='ready'&&v.actorId===identity.actorId&&v.sessionId===identity.sessionId&&v.connectionId===account.scopeId&&Array.isArray(v.items)&&v.items.length<=1000?v.items:null;
   const knownNames=new Map<string,{campaignName:string|null;groupName:string|null;productName:string|null}>(),seenNames=new Set<string>();
   const products=new Map<string,CalendarProfileTarget>();
   for(const item of portfolioItems??[]){
    if(!object(item)||typeof item.campaignId!=='string'||typeof item.groupId!=='string'||typeof item.productId!=='string')continue;
    const {campaignId,groupId,productId}=item,key=scopeKey(campaignId,groupId,productId);
    if(seenNames.has(key)){knownNames.delete(key);products.delete(key);continue;}
    seenNames.add(key);
    const labels={campaignName:name(item.campaignName,campaignId),groupName:name(item.groupName,groupId),productName:name(item.name,productId)};
    knownNames.set(key,labels);
    if(/^cmp-[A-Za-z0-9-]{1,100}$/.test(campaignId)&&/^grp-[A-Za-z0-9-]{1,100}$/.test(groupId)&&/^nad-[A-Za-z0-9-]{1,100}$/.test(productId)){
     products.set(key,{connectionId:account.scopeId,campaignId,groupId,productId,campaignName:labels.campaignName??undefined,groupName:labels.groupName??undefined,productName:labels.productName??undefined});
    }
   }
   if(current()){
    if(portfolio&&boardLayout&&!historyOnly){
     if(portfolioItems)setPortfolioProducts(previous=>[...previous,...products.values()]);
     else setPortfolioFailures(previous=>[...previous,account.scopeId]);
    }
    if(!validOverview)failed.push(account);
   }
   return profiles.map(profile=>{const labels=knownNames.get(scopeKey(profile.campaignId,profile.groupId,profile.productId));return {account,profile,campaignName:labels?.campaignName??null,groupName:labels?.groupName??null,productName:labels?.productName??null};});
  }));if(!current())return;results.forEach((r,i)=>r.status==='fulfilled'?rows.push(...r.value):failed.push(part[i]));}if(current()){setEntries(rows);setLoadedContext(context);setFailures(failed);setBusy(false);}})().catch(()=>{if(currentContext.current===context&&live.current&&activeRef.current&&epoch.current===ticket){setBusy(false);setFailures(accounts);}});
  return()=>{live.current=false;epoch.current++;};
 },[active,api,portfolio,identity.actorId,identity.sessionId,accountKey,refresh,selectedConnectionId,boardLayout,historyOnly]);
 const registrations=useProfileRegistrations({identity,api:advertisingSchedule,targets:(loadedContext===context?entries:[]).map(registrationTarget),active});
 const registration=(e:Entry)=>{const value=registrations.values[registrationKey(registrationTarget(e))];return value?withRegistrationTime(value,e.profile as Parameters<typeof withRegistrationTime>[1]):null;};
 const currentEntries=loadedContext===context?entries:[],dates=weekDates(date),accountRows=currentEntries.filter(e=>!filter||e.account.scopeId===filter),groups=[...new Map(accountRows.map(e=>[JSON.stringify([e.account.scopeId,e.profile.groupId]),e])).entries()];
 const visible=accountRows.filter(e=>(!groupFilter||JSON.stringify([e.account.scopeId,e.profile.groupId])===groupFilter)&&(!selectedOnly||e.profile.selected)&&(!boardLayout||!boardProduct||productKey(target(e))===boardProduct));
 const category=(entry:Entry)=>{const state=registration(entry);return state?.kind==='stopped'||state?.kind==='completed'?'closed':state?.kind;};
 const entryKey=(entry:Entry)=>entry.account.scopeId+':'+entry.profile.id;
 const productEntries=new Map<string,Entry>();
 for(const entry of accountRows){
  const key=productKey(target(entry));
  if(!productEntries.has(key)||entry.profile.selected)productEntries.set(key,entry);
 }
 const productChoices=new Map<string,CalendarProfileTarget>();
 if(boardLayout&&loadedContext===context){
  for(const scope of portfolioProducts){if(!filter||scope.connectionId===filter)productChoices.set(productKey(scope),scope);}
  for(const [key,entry] of productEntries)productChoices.set(key,target(entry));
 }
 const selectedEntry=accountRows.find(entry=>entryKey(entry)===selectedBoard?.key&&productKey(target(entry))===boardProduct)??productEntries.get(boardProduct);
 const selectedScope=selectedEntry?target(selectedEntry):productChoices.get(boardProduct);
 const selectedName=selectedScope?.productName??'상품 이름 확인 필요';
 const missingSchedule=failures.some(account=>account.scopeId===selectedScope?.connectionId)?'일정 확인 필요':'저장 일정 없음';
 const selectedStatus=selectedEntry?registration(selectedEntry):null;
 const selectedSpan=selectedEntry&&selectedBoard?.date===dates[0]?weekBars(selectedEntry.profile,dates).find(bar=>bar.key===selectedBoard.span):null;
 const recent=(historyOnly||!boardLayout?currentEntries:accountRows).flatMap(entry=>{const value=registration(entry);return (historyOnly||!boardProduct||productKey(target(entry))===boardProduct)&&value&&['running','stopped','completed'].includes(value.kind)?[{entry,value}]:[]}).sort((a,b)=>(b.value.updatedAtMs??0)-(a.value.updatedAtMs??0));
 const grouped=visible.filter(entry=>weekBars(entry.profile,dates).length&&(showSaved||registration(entry)?.registered===true||category(entry)==='closed'));
 const shown=grouped.filter(entry=>boardFilter==='all'||category(entry)===boardFilter);
 const weekBase=Date.parse(dates[0]+'T00:00:00Z');
 const relativeNow=(Date.now()+9*3600000-weekBase)/60000;
 function moveWeek(delta:number){const d=new Date(date+'T00:00:00Z');if(calendarMode==='month'){d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+delta);}else d.setUTCDate(d.getUTCDate()+delta*7);setDate(d.toISOString().slice(0,10));}
 function choose(entry:Entry,week=dates[0],span:number|null=null){if(week!==dates[0])setDate(week);setBoardProduct(productKey(target(entry)));setSelectedBoard({key:entryKey(entry),date:week,span});}
 function edit(entry:Entry){if(registration(entry)?.registered){setMessage(boardLayout?'등록된 예약은 상품 상세에서 기존 예약을 취소한 뒤 예약 편집에서 새 시간을 확정하세요.':'등록된 예약은 운영 현황의 예약 변경에서 취소 범위와 새 시간을 확인해 수정하세요. 저장본 편집만으로 예약을 바꾸지 않습니다.');onOpenReport?.(target(entry));return;}if(boardLayout&&onOpenProfile){onOpenProfile(target(entry));return;}setEditorPending(false);setEditContext(context);setEditing(entry);setDraft(structuredClone(entry.profile.settings));setMessage('');setLastSaved(null);}
 async function save(){if(!active||!api||editorPending||!editing||!draft||!validProductSettings(draft)||editContext!==context||pending.current!==null)return;setSaving(true);const ticket=epoch.current;pending.current=ticket;const e=editing,p=e.profile,scope={connectionId:e.account.scopeId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId};
  try{const list=await api.request({action:'list',...scope});if(!live.current||!activeRef.current||epoch.current!==ticket||currentContext.current!==context)return;if(!object(list)||list.status!=='ready'||list.actorId!==identity.actorId||list.sessionId!==identity.sessionId||!Object.entries(scope).every(([k,v])=>list[k]===v)||!Array.isArray(list.items)||!list.items.some(x=>object(x)&&x.id===p.id&&x.revision===p.revision))throw Error('conflict');const result=await api.request({action:'save',...scope,profileId:p.id,expectedRevision:p.revision,operationId:crypto.randomUUID(),name:p.name,settings:draft,representativeKeyword:p.representativeKeyword,searchSurface:p.searchSurface,device:p.device,schedule:p.schedule});if(!live.current||!activeRef.current||epoch.current!==ticket||currentContext.current!==context)return;if(!object(result)||result.status!=='ready'||result.actorId!==identity.actorId||result.sessionId!==identity.sessionId||!Object.entries(scope).every(([k,v])=>result[k]===v)||!object(result.item)||result.item.id!==p.id||result.item.revision!==p.revision+1)throw Error('conflict');setLastSaved({context,entry:e});setEditing(null);setDraft(null);setRefresh(n=>n+1);}catch{if(live.current&&activeRef.current&&epoch.current===ticket&&currentContext.current===context)setMessage('저장하지 못했습니다. 실행 중이거나 다른 곳에서 변경됐을 수 있습니다. 새로고침 후 확인하세요.');}finally{if(pending.current===ticket)pending.current=null;if(live.current&&activeRef.current&&epoch.current===ticket&&currentContext.current===context)setSaving(false);}}
 if(!api)return null;
 const currentHistory=boardLayout&&<section className="board-card board-history" aria-label="최근 운영 이력"><div className="board-card-heading"><div><h3>{historyOnly?'상품별 운영 이력':'최근 운영 이력'}</h3><p>확인된 운영 상태와 시각</p></div>{!historyOnly&&onOpenHistory&&<button type="button" onClick={onOpenHistory}>전체 이력 보기</button>}</div>
  {busy?<p role="status">운영 상태 확인 중…</p>:recent.length===0?<p className="board-empty">현재 조회에서 확인된 진행·종료 기록이 없습니다.</p>:<ol>{recent.slice(0,historyOnly?recent.length:4).map(({entry,value})=><li key={entryKey(entry)}><button type="button" onClick={()=>onOpenReport?.(target(entry))}><strong>{entry.productName??entry.profile.name}</strong><span>{value.label} · {value.updatedAtMs?new Date(value.updatedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'시각 확인 필요'}</span></button></li>)}</ol>}
 </section>;
 if(historyOnly)return <>{currentHistory}</>;
 const monthStart=date.slice(0,7)+'-01',firstMonthWeek=weekDates(monthStart)[0];
 const monthWeeks=Array.from({length:6},(_,i)=>weekDates(dateAt(Date.parse(firstMonthWeek+'T00:00:00Z'),i*7))).filter(week=>week[0].slice(0,7)<=date.slice(0,7));
 const hasWeek=(entry:Entry,week:string[])=>weekBars(entry.profile,week).length>0&&(showSaved||registration(entry)?.registered===true||category(entry)==='closed');
 const periodEntries=calendarMode==='month'?visible.filter(entry=>monthWeeks.some(week=>hasWeek(entry,week))):grouped;
 const boardCounts=<div className="calendar-board-status" role="group" aria-label="상품 운영 상태">{boardStates.map(([key,label])=><button key={key} type="button" aria-pressed={boardFilter===key} onClick={()=>setBoardFilter(key)}><span>{key==='all'&&boardLayout?'전체 일정':label}</span><strong>{busy?'—':key==='all'?periodEntries.length:periodEntries.filter(e=>category(e)===key).length}</strong></button>)}</div>;
 return <section className={'operations-calendar operations-calendar-compact'+(boardLayout?' production-board':'')} aria-label="업체별 운영 캘린더">
  {boardLayout&&boardCounts}
  <div className={boardLayout?'board-columns':undefined}><section className={boardLayout?'board-card board-calendar-card':undefined}>
  <div className="board-card-heading profile-heading"><div><h3>{boardLayout?'운영 캘린더':'상품별 운영 보드'}</h3>{boardLayout&&<p>자정을 넘는 일정은 한 막대로 이어집니다.</p>}</div><div className="board-actions">{!boardLayout&&<button type="button" disabled={busy||saving} onClick={()=>setRefresh(n=>n+1)}>새로고침</button>}{boardLayout&&onNewReservation&&<button className="board-primary" type="button" onClick={onNewReservation}>+ 예약</button>}</div></div>
  <div className="operations-calendar-toolbar">
   <div className="calendar-week-navigation"><button type="button" aria-label={calendarMode==='month'?'이전 달':'이전 주'} onClick={()=>moveWeek(-1)}>‹</button><strong>{calendarMode==='month'?date.slice(0,7):dates[0]+' ~ '+dates[6]}</strong><button type="button" aria-label={calendarMode==='month'?'다음 달':'다음 주'} onClick={()=>moveWeek(1)}>›</button><button type="button" onClick={()=>setDate(kstDay())}>오늘</button></div>
   {boardLayout&&<><label>조회할 상품<select value={selectedScope?boardProduct:''} onChange={event=>{setBoardProduct(event.target.value);setSelectedBoard(null);setGroupFilter('');}}><option value="">전체 상품</option>{[...productChoices].map(([key,scope])=><option key={key} value={key}>{[scope.productName??'상품 이름 확인 필요',scope.groupName,!filter?accounts.find(account=>account.scopeId===scope.connectionId)?.name:null].filter(Boolean).join(' · ')}</option>)}</select></label><div className="board-segment" aria-label="달력 단위"><button type="button" aria-pressed={calendarMode==='week'} onClick={()=>setCalendarMode('week')}>주간</button><button type="button" aria-pressed={calendarMode==='month'} onClick={()=>setCalendarMode('month')}>월간</button></div></>}
  </div>
  {!boardLayout&&boardCounts}
  {busy?<p role="status">업체별 저장 일정을 확인하고 있습니다…</p>:boardLayout&&calendarMode==='month'?<div className="board-month" aria-label="월간 운영 일정">{monthWeeks.map(week=><section key={week[0]} aria-label={week[0]+' 주'}>{week.map((day,index)=><div key={day} className={day===kstDay()?'is-today':undefined}><strong>{days[index]} {day.slice(8)}</strong></div>)}{periodEntries.filter(entry=>boardFilter==='all'||category(entry)===boardFilter).flatMap(entry=>hasWeek(entry,week)?weekBars(entry.profile,week).map(bar=><button key={entryKey(entry)+':'+bar.key} type="button" style={{gridColumn:(bar.left+1)+' / '+(bar.right+2)}} onClick={()=>{choose(entry,week[0],bar.key);setCalendarMode('week');}}><strong>{entry.productName??entry.profile.name}</strong><small>{!entry.profile.selected?'미선택 · ':null}{bar.label}</small></button>):[])}</section>)}</div>:<div className="operations-calendar-scroll" tabIndex={0} aria-label="상품·요일 운영 시간표"><table className="calendar-board-table"><caption className="calendar-caption">상품별 운영 시간표 · 한국시간</caption>
   <thead><tr><th scope="col">상품 · 그룹</th>{days.map((d,i)=><th scope="col" key={d} className={dates[i]===kstDay()?'is-today':''}>{d}<small>{dates[i].slice(5)}</small></th>)}</tr></thead>
   <tbody>{shown.map(e=>{
    const status=registration(e),state=category(e);
    return <tr key={`${e.account.scopeId}:${e.profile.id}`}><th scope="row">{boardLayout?<button className="board-product-link" type="button" aria-pressed={selectedEntry===e} onClick={()=>choose(e)}>{e.productName??e.profile.name}</button>:<strong>{e.productName??'상품 이름 확인 필요'}</strong>}<small>{company(e.account)} · {e.groupName??'그룹 이름 확인 필요'}</small>
     {!boardLayout&&<><button className="calendar-profile-name" type="button" onClick={()=>edit(e)}>{e.profile.name}</button><small>{status?.label??'예약 상태 확인 필요'}</small>
     <div className="calendar-row-actions">{onOpenProfile&&<button type="button" onClick={()=>onOpenProfile(target(e))}>그룹 설정</button>}{onOpenReport&&<button type="button" onClick={()=>onOpenReport(target(e))}>상태·기록</button>}</div></>}</th>
     <td colSpan={7}><div className="calendar-board-lanes">{weekBars(e.profile,dates).map(bar=>{
      const running=state==='running'&&bar.start<=relativeNow&&relativeNow<bar.end;
      const future=status?.registered&&bar.start>relativeNow;
      const label=running?'진행':future?'예약':state==='closed'?'종료·중지':status?.registered?'등록됨':state==='attention'?'확인 필요':'미등록';
      return <button key={bar.key} type="button" style={{gridColumn:`${bar.left+1}/${bar.right+2}`,gridRow:bar.lane+1}}
       className={'calendar-slot '+(status?.registered?'is-registered':'is-unregistered')+(running?' board-running':future?' board-waiting':state==='closed'?' board-closed':'')}
       aria-label={`${!e.profile.selected?'미선택 · ':''}${bar.label} ${label}`} aria-pressed={boardLayout?selectedEntry===e&&selectedSpan?.key===bar.key:undefined} onClick={()=>{if(boardLayout)choose(e,dates[0],bar.key);else if(state==='closed'&&onOpenReport)onOpenReport(target(e));else edit(e);}}>
       <b>{label}{bar.overnight?' · 자정 넘김':''}</b><span>{!e.profile.selected?'미선택 · ':null}{bar.label}</span></button>;
     })}</div></td></tr>;
   })}</tbody></table>{shown.length===0&&<p>현재 필터에 표시할 일정이 없습니다. 저장한 시간표는 ‘저장한 시간표도 보기’에서 확인하세요.</p>}</div>}
  <details className="board-filters" open={boardLayout?undefined:true}><summary>보기 설정</summary><div className="operations-calendar-toolbar"><label>업체 필터<select aria-label="업체 필터" value={filter} onChange={e=>{setFilterSelection({advertiser:selectedConnectionId,value:e.target.value});setGroupFilter('');resetBoardProduct();}}><option value="">전체 업체</option>{accounts.map(a=><option value={a.scopeId} key={a.scopeId}>{company(a)}</option>)}</select></label><label>그룹 필터<select value={groupFilter} onChange={e=>{setGroupFilter(e.target.value);resetBoardProduct();}}><option value="">전체 그룹</option>{groups.map(([key,e])=><option key={key} value={key}>{!filter?`${company(e.account)} · `:''}{e.groupName??'그룹 이름 확인 필요'}</option>)}</select></label><label><input type="checkbox" checked={showSaved} onChange={e=>setShowSaved(e.target.checked)}/>저장한 시간표도 보기</label><label><input type="checkbox" checked={selectedOnly} onChange={e=>setSelectedOnly(e.target.checked)}/>불러온 설정만 보기</label>{boardLayout&&<button type="button" disabled={busy||saving} onClick={()=>setRefresh(n=>n+1)}>새로고침</button>}</div></details>
  {boardLayout&&portfolioFailures.some(id=>!filter||id===filter)&&<p role="status">일부 등록 상품을 확인하지 못했습니다. 보기 설정에서 새로고침할 수 있습니다.</p>}
  </section>
  {boardLayout&&<aside className="board-card board-selection" aria-label="선택한 상품과 일정">
   <p>상품 현재 상태</p>{active&&selectedScope?<><div className="board-card-heading"><h3>{selectedName}</h3><span className="board-state">{selectedEntry?selectedStatus?.label??'확인 중':missingSchedule}</span></div>
   <GroupAdvertisingPanel key={productKey(selectedScope)} api={groupAdvertising} identity={identity} {...selectedScope} compact allowControl={false} boardSummary/>
   <div className="board-actions">{onOpenProfile&&<button type="button" className="board-primary" onClick={()=>onOpenProfile(selectedScope)}>이 상품 예약·입찰</button>}{onOpenReport&&<button type="button" onClick={()=>onOpenReport(selectedScope)}>상세·기록</button>}</div>
   {selectedEntry&&<section className="board-selected-slot"><h4>선택한 일정</h4>{selectedSpan?<><strong>{dateAt(weekBase,Math.floor(selectedSpan.start/1440)).slice(5)} · {selectedSpan.label}</strong><p>{selectedSpan.overnight?'시작일과 종료일이 다른 한 번의 회차':'같은 날 종료'}</p><p>{selectedEntry.profile.schedule.endAction==='stop_ad'?'종료 시 광고와 자동입찰 중지':'종료 시 자동입찰 중지'}</p><button type="button" onClick={()=>edit(selectedEntry)}>일정 편집</button></>:<p>캘린더에서 일정을 선택하세요.</p>}</section>}
   </>:<p className="board-empty">조회할 상품을 선택하면 광고 상태와 일정을 확인할 수 있습니다.</p>}</aside>}
  </div>
  {boardLayout&&active&&selectedScope&&<section className="board-card board-keywords" aria-label="상품 키워드"><div className="board-card-heading"><h3>{selectedName} 키워드</h3><small>네이버애즈 · 최근 30일</small></div><KeywordOperations key={productKey(selectedScope)} scope={{connectionId:selectedScope.connectionId,campaignId:selectedScope.campaignId,groupId:selectedScope.groupId,productId:selectedScope.productId}} identity={identity} read={api.keywords} cross={crossExclusions} editable={selectedEntry?.profile.selected===true} inlineBoard/></section>}
  {currentHistory}
  {currentEntries.some(e=>!registration(e)||registration(e)?.kind==='unavailable')&&<p role="alert">일부 예약 상태를 아직 확인하지 못했습니다. 표시된 목록만으로 전체 예약 유무를 확정할 수 없습니다.</p>}{failures.length>0&&<p role="alert">일정을 확인하지 못한 업체: {failures.map(company).join(', ')}</p>}
  {!busy&&shown.some(e=>!e.groupName)&&<p className="scope-note">일부 그룹 이름을 확인하지 못했습니다. 이름을 임의로 표시하지 않으며 새로고침으로 다시 확인할 수 있습니다.</p>}
  {editing&&draft&&editContext===context&&<section className="calendar-editor" aria-label="캘린더 일정 수정"><div className="profile-heading"><div><h4>{company(editing.account)} · {editing.groupName??'그룹 이름 확인 필요'}</h4><p>{editing.profile.name}</p></div><button type="button" disabled={saving} onClick={()=>{setEditing(null);setDraft(null);}}>취소</button></div><p className="calendar-edit-warning">시간표 저장은 광고나 자동입찰을 시작하지 않습니다. 운영 중에는 저장이 거절될 수 있습니다. 그룹 설정에서 운영 상태를 확인한 뒤 변경 설정을 적용하고 운영 ON으로 반영하세요.</p><ScheduleWeekEditor key={`${context}:${editing.profile.id}:${editing.profile.revision}`} windows={draft.windows} minBid={draft.minBid} maxBid={draft.maxBid} disabled={saving} onPendingChange={setEditorPending} onChange={windows=>setDraft({...draft,windows})}/><div className="calendar-save-actions"><button type="button" disabled={saving||editorPending||!validProductSettings(draft)} onClick={()=>void save()}>{saving?'저장 확인 중…':'변경 일정 저장'}</button><span>{editorPending?'선택한 시간을 먼저 ‘시간표에 적용’하거나 닫아주세요. 적용 전에는 저장할 수 없습니다.':'저장 후 해당 그룹 설정을 열어 적용 상태를 확인합니다.'}</span></div></section>}
  {lastSaved?.context===context&&<div className="calendar-save-result" role="status"><strong>시간표를 저장했습니다.</strong><span>현재 실행에는 자동 반영하지 않았습니다.</span>{onOpenProfile?<button type="button" onClick={()=>onOpenProfile(target(lastSaved.entry))}>저장 후 해당 그룹 설정 열기</button>:<span>그룹 설정에서 이 저장 설정을 불러와 운영 상태를 확인하세요.</span>}{onOpenReport&&<button type="button" onClick={()=>onOpenReport(target(lastSaved.entry))}>이 그룹 운영 기록 보기</button>}</div>}
  <p role="status">{message}</p>
 </section>;
}
