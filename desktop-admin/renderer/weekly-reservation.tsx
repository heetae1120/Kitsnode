import {scopedItems,portfolioRows,joinProducts,collectShoppingProducts,type WeeklyCatalog} from './weekly-catalog';
import {useEffect,useRef,useState,useMemo,type ReactNode} from 'react';
import {reservationPeriod,reservationProductKey as key,reviewReservations,registerReservations,type ReservationDates,type ReservationProduct,type ReservationReview,type ReservationResult,type ReservationServices} from './batch-reservation';
import {isAdvertisingProfile,type AdvertisingProfile} from './saved-advertising-profiles';
import {registrationKey,useProfileRegistrations,withRegistrationTime} from './profile-registration';
import type {PortfolioApi} from './registered-products';
import {validProductSettings,type ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';

type Identity={actorId:string;sessionId:string};
type Props={
 renderBoard?:(back:()=>void)=>ReactNode;
 identity:Identity;connectionId:string;initialTargets:ReservationProduct[];portfolio?:PortfolioApi;
 catalog?:WeeklyCatalog;profileReader?:ReservationServices['profiles'];services?:ReservationServices;management:ReactNode;advanced?:ReactNode;
 onEditSettings?:(product:ReservationProduct)=>void;
};
type Saved=AdvertisingProfile & {campaignId:string;groupId:string;productId:string};
type Bid={minBid:number;maxBid:number;maxChange:number;dailyBudget:number|null;pcRank:number};
type Draft={keyword?:string;id:string;revision:number;values:Partial<Bid>};
const weekdays=['월','화','수','목','금','토','일'];
const day=86400000,kst=32400000;
const stamp=(date:string)=>Date.parse(date+'T00:00:00Z');
const iso=(ms:number)=>new Date(ms).toISOString().slice(0,10);
const money=(n:number|null)=>n===null?'미설정':n.toLocaleString('ko-KR')+'원';
const label=(at:number)=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at);
const clock=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
const duration=(ms:number)=>Math.floor(ms/3600000)+'시간 '+Math.floor(ms/60000)%60+'분';
const scoped=(value:unknown,prefix:string):value is string=>typeof value==='string'&&new RegExp('^'+prefix+'-[A-Za-z0-9-]{1,100}$').test(value);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function validProduct(x:unknown):x is Saved{
 return object(x)&&scoped(x.campaignId,'cmp')&&scoped(x.groupId,'grp')&&scoped(x.productId,'nad')&&isAdvertisingProfile(x);
}
function defaults(){
 const start=new Date(Math.ceil((Date.now()+kst+15*60000)/3600000)*3600000).toISOString();
 const end=new Date(Date.parse(start)+3600000).toISOString();
 return {startDate:start.slice(0,10),startTime:start.slice(11,16),endDate:end.slice(0,10),endTime:end.slice(11,16)};
}
function week(base:string){
 const start=stamp(base)-((new Date(stamp(base)).getUTCDay()+6)%7)*day;
 return weekdays.map((_,i)=>iso(start+i*day));
}
function times(profile:Saved,date:string,weekday:number){
 const schedule=profile.schedule;
 if(schedule.mode==='dated'&&(date<(schedule.startDate??'')||date>(schedule.endDate??'')))return [];
 return profile.settings.windows.filter(w=>w.day===weekday);
}
function override(profile:Saved,draft:Draft):ProductSettings{
 if(draft.id!==profile.id||draft.revision!==profile.revision)throw Error('저장 설정이 변경됐습니다. 새로고침한 뒤 다시 확인해 주세요.');
 const {pcRank,...changes}=draft.values;
 const settings={...profile.settings,...changes};
 const windows=settings.windows.map(w=>({...w,pcRank:pcRank??w.pcRank,maxBid:changes.maxBid??w.maxBid}));
 if(!validProductSettings({...settings,windows}))throw Error('목표 순위, 입찰 금액, 광고비 한도를 확인해 주세요.');
 return {...settings,windows};
}
function Preview({review,busy,cancel,confirm,status}:{review:ReservationReview;busy:boolean;cancel:()=>void;confirm:()=>void;status:string}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const node=dialog.current;node?.showModal();return()=>node?.close();},[]);
 const {period,targets}=review;
 return <dialog className="wc-dialog" ref={dialog} aria-label="예약 미리보기" onCancel={e=>{e.preventDefault();if(!busy)cancel();}}>
  <h3>예약 미리보기</h3><p>한국 시간 · {targets.length}개 상품</p>
  <dl><div><dt>시작</dt><dd>{label(period.startsAt)}</dd></div>
   <div><dt>종료</dt><dd>{label(period.endsAt)}</dd></div>
   <div><dt>운영 시간</dt><dd>{duration(period.endsAt-period.startsAt)}</dd></div></dl>
  <div className="wc-end"><b>종료 동작</b><span>광고와 자동입찰 중지</span></div>
  {targets.map(({product,data})=><section key={key(product)}>
   <b>{product.productName??product.productId} · {data.representativeKeyword}</b>
   <p>{product.campaignName} / {product.groupName}</p>
   <p>최소 {money(data.settings.minBid)} · 최대 {money(data.settings.maxBid)} · 변경 폭 {money(data.settings.maxChange)} · 일 한도 {money(data.settings.dailyBudget)}</p>
   {data.settings.windows.map(w=><div key={w.day}>{weekdays[w.day]} {clock(w.startMinute)} – {clock(w.endMinute)} · PC {w.pcRank}위 · 상한 {money(w.maxBid)}</div>)}
  </section>)}
  {review.cohorts.flatMap(c=>c.preview.groups.filter(g=>g.add.length||g.remove.length).map(g=><p key={g.groupId}>{g.profileName} · 교차 제외 검색어 추가 {g.add.map(x=>x.keyword).join(', ')||'없음'} / 제거 {g.remove.map(x=>x.keyword).join(', ')||'없음'}</p>))}
  <p><strong>확인 즉시 그룹과 소재를 ON으로 변경합니다.</strong><br/>시작 시각에 캠페인을 켜고 자동입찰을 시작합니다.</p>
  {busy&&<p role="status">{status}</p>}
  <div className="wc-actions"><button type="button" disabled={busy} onClick={cancel}>다시 편집</button><button type="button" disabled={busy} onClick={confirm} className="board-primary">{busy?'등록 중…':'확인'}</button></div>
 </dialog>;
}
export function WeeklyReservation({renderBoard,identity,connectionId,initialTargets,portfolio,services,catalog,profileReader=services?.profiles,management,advanced,onEditSettings}:Props){
 const [showBoard,setShowBoard]=useState(false);
 const [filter,setFilter]=useState('all');
 const bar=useRef<HTMLElement>(null);
 useEffect(()=>{
  const element=bar.current,host=element?.closest('#main-workspace')??element?.closest('main');
  if(!element||!host)return;
  const adjust=()=>host.style.setProperty('--save-area',element.offsetHeight+'px');
  const observer=new ResizeObserver(adjust);
  adjust();observer.observe(element);
  return()=>{observer.disconnect();host.style.removeProperty('--save-area')};
 },[]);
 const [dates,setDates]=useState(defaults),[products,setProducts]=useState<ReservationProduct[]>([]),[profiles,setProfiles]=useState<Saved[]>([]);
 const [chosen,setChosen]=useState(initialTargets),[focus,setFocus]=useState(initialTargets[0]?key(initialTargets[0]):'');
 const [drafts,setDrafts]=useState(new Map<string,Draft>()),[review,setReview]=useState<ReservationReview|null>(null);
 const [weekStart,setWeekStart]=useState(dates.startDate),[search,setSearch]=useState(''),[refresh,setRefresh]=useState(0);
 const [panel,setPanel]=useState<'manage'|'advanced'|null>(null),[status,setStatus]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [results,setResults]=useState<ReservationResult[]>([]);
 const [removal,setRemoval]=useState<{profile:Saved;updatedAtMs:number;product:ReservationProduct}|null>(null);
 const [unknownRemoval,setUnknownRemoval]=useState(new Set<string>());
 const removeDialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(!removal)return;
  const element=removeDialog.current;
  element?.showModal();
  return()=>element?.close();
 },[removal]);
 const pending=useRef(false),live=useRef(true),didSelect=useRef(false);
 const {actorId,sessionId}=identity;
 const [remote,setRemote]=useState<ReservationProduct[]>([]);
 const [catalogState,setCatalogState]=useState<'loading'|'partial'|'ready'|'idle'>('idle');
 const [scan,setScan]=useState(0);
 const [sourceWarning,setSourceWarning]=useState('');
 const [loaded,setLoaded]=useState(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{
  let current=true;
  setLoading(true);
  const scope={actorId,sessionId,connectionId};
  async function load(){
   // Each source publishes independently. The first usable list is interactive
   // even while the other snapshot and shopping catalog are still loading.
   const missing=new Set<string>();
   const publish=(rows:ReservationProduct[])=>{
    if(!current)return;
    setProducts(existing=>joinProducts(existing,rows));
    if(rows.length){setLoaded(true);setLoading(false)}
   };
   const snapshot=async(name:string,request:()=>Promise<unknown>|undefined)=>{
    try{
     const rows=scopedItems(await request(),scope);
     if(rows)return rows;
    }catch{/* Report a partial snapshot without blocking the other source. */}
    missing.add(name);
    return null;
   };
   const registered=snapshot('등록 상품',()=>portfolio?.list({connectionId})).then(rows=>{
    const items=portfolioRows(rows??[]);
    publish(items);
    return items;
   });
   const overview=snapshot('저장 설정',()=>profileReader?.request({action:'overview',connectionId})).then(rows=>{
    const saved=rows&&rows.every(validProduct)?rows:null;
    if(!saved)missing.add('저장 설정');
    if(current)setProfiles(saved??[]);
    const known=(saved??[]).map(({campaignId,groupId,productId})=>({campaignId,groupId,productId}));
    publish(known);
    return known;
   });
   const [items,known]=await Promise.all([registered,overview]);
   if(current){
    const verified=joinProducts(items,known);
    const available=new Set(verified.map(key));
    setProducts(previous=>joinProducts(previous.filter(p=>available.has(key(p))),verified));
    setSourceWarning([...missing].join(' · '));
   }
  }
  void load().catch(()=>{if(current)setSourceWarning('등록 상품 및 저장 설정')}).finally(()=>{
   if(current){setLoading(false);setLoaded(true)}
  });
  return()=>{current=false;};
 },[portfolio,profileReader,actorId,sessionId,connectionId,refresh]);
 useEffect(()=>{
  if(!loaded||!catalog||panel)return;
  let current=true;
  setCatalogState('loading');
  // Never launch the next catalog read while the manual product picker owns it.
  const timer=setTimeout(()=>{
   const seen:ReservationProduct[]=[];
   void collectShoppingProducts(catalog,{actorId,sessionId,connectionId},()=>current,batch=>{
    seen.push(...batch);
    if(current)setRemote(previous=>joinProducts(previous,batch));
   }).then(({partial})=>{
    if(!current)return;
    if(!partial){
     const currentIds=new Set(seen.map(key));
     setRemote(previous=>joinProducts(previous.filter(p=>currentIds.has(key(p))),seen));
    }
    setCatalogState(partial?'partial':'ready');
   }).catch(()=>{if(current)setCatalogState('partial');});
  },0);
  return()=>{current=false;clearTimeout(timer);};
 },[catalog,actorId,sessionId,connectionId,loaded,scan,panel]);
 const scope=(profile:Saved)=>({connectionId,campaignId:profile.campaignId,groupId:profile.groupId,productId:profile.productId,profileId:profile.id,revision:profile.revision});
 const {values,refresh:refreshSchedule}=useProfileRegistrations({identity,api:services?.schedule,targets:profiles.map(scope)});
 const registration=(profile:Saved)=>{
  const state=values[registrationKey(scope(profile))];
  return state&&withRegistrationTime(state,profile);
 };
 const active=(p:ReservationProduct)=>(byProduct.get(key(p))??[]).filter(s=>registration(s)?.registered);
 // A selection must never affect table order, including when an older target disappeared.
 const all=useMemo(()=>joinProducts(products,remote),[products,remote]);
 useEffect(()=>{
  if(loading||didSelect.current||!all.length)return;
  if(!initialTargets.length){setChosen([all[0]]);setFocus(key(all[0]));}
  didSelect.current=true;
 },[loading,all,initialTargets.length]);
 const byProduct=useMemo(()=>{
  const result=new Map<string,Saved[]>();
  for(const item of profiles){
   const id=key(item);
   if(!result.has(id))result.set(id,[]);
   result.get(id)!.push(item);
  }
  return result;
 },[profiles]);
 const categories=all.map(p=>{
  const states=(byProduct.get(key(p))??[]).map(registration);
  if(states.some(v=>v?.kind==='running'))return 'running';
  if(states.some(v=>v?.kind==='waiting'))return 'waiting';
  if(states.some(v=>!v||['processing','attention','unavailable'].includes(v.kind)))return 'attention';
  if(states.some(v=>v?.kind==='completed'||v?.kind==='stopped'))return 'completed';
  return 'idle';
 });
 const stateLabels:Record<string,string>={running:'운영 중',waiting:'예약 대기',attention:'확인 필요',completed:'종료·중지',idle:'예약 없음'};
 const statesById=new Map(all.map((p,i)=>[key(p),categories[i]]));
 const shown=all.filter((p,i)=>filter==='all'||categories[i]===filter).filter(p=>[p.productName,p.groupName,p.campaignName].join(' ').toLowerCase().includes(search.toLowerCase()));
 const selected=all.find(p=>key(p)===focus);
 const profile=profiles.find(p=>p.selected&&key(p)===focus);
 const draft=drafts.get(focus);
 const days=week(weekStart);
 const included=(p:ReservationProduct)=>chosen.some(a=>key(a)===key(p));
 const locked=busy||!!review||!!removal;
 const invalidSelection=chosen.some(p=>!all.some(t=>key(t)===key(p)));
 function pick(p:ReservationProduct){
  if(locked)return;
  setChosen([p]);setFocus(key(p));setStatus('');setResults([]);
 }
 function toggle(p:ReservationProduct){
  const choices=included(p)?chosen.filter(x=>key(x)!==key(p)):[...chosen,p];
  setChosen(choices);
  if(!choices.some(item=>key(item)===focus))setFocus(choices[0]?key(choices[0]):'');
  setResults([]);setStatus('');
 }
 function change(field:keyof ReservationDates,value:string){
  setDates(old=>({...old,[field]:value}));setStatus('');setResults([]);
  if(field==='startDate'&&Number.isFinite(stamp(value)))setWeekStart(value);
 }
 function chooseDay(date:string){
  const span=Math.max(0,stamp(dates.endDate)-stamp(dates.startDate))||0;
  change('startDate',date);change('endDate',iso(stamp(date)+span));
 }
 function edit(field:keyof Bid,value:number){
  if(!profile)return;
  const next=new Map(drafts);
  next.set(focus,{...draft,id:profile.id,revision:profile.revision,values:{...draft?.values,[field]:value}});
  setDrafts(next);setStatus('');setResults([]);
 }
 async function run(action:()=>Promise<void>){
  if(pending.current)return;
  pending.current=true;setBusy(true);setStatus('');
  try{await action();}
  catch(error){if(live.current)setStatus(error instanceof Error?error.message:'예약 확인 중 오류가 발생했습니다.');}
  finally{pending.current=false;if(live.current)setBusy(false);}
 }
 function cancelReservation(){
  const api=services?.schedule;
  if(!removal||!api?.cancel||pending.current)return;
  const {profile,updatedAtMs,product}=removal;
  const {revision,...target}=scope(profile);
  if(unknownRemoval.has(profile.id))return;
  void run(async()=>{
   try{
    let result:unknown;
    try{result=await api.cancel({...target,expectedProfileRevision:revision,expectedUpdatedAtMs:updatedAtMs});}catch{result=null;}
    if(!live.current)return;
    if(!object(result)||result.status!=='ready'||result.actorId!==actorId||result.sessionId!==sessionId||
     !Object.entries(target).every(([k,v])=>result[k]===v)||!object(result.record)||result.record.phase!=='disarmed'){
     const reason=object(result)?result.reason:null;
     if(reason==='record_changed')throw Error('예약이 변경되었습니다. 최신 상태를 확인한 뒤 다시 선택해 주세요.');
     if(reason==='session_changed')throw Error('로그인 세션이 바뀌었습니다. 운영 보드에서 예약 권한을 확인해 주세요.');
     if(reason==='not_waiting'||reason==='campaign_busy')throw Error('대기 중인 예약만 삭제할 수 있습니다. 운영 중인 캠페인과 입찰 상태를 확인해 주세요.');
     setUnknownRemoval(old=>new Set(old).add(profile.id));
     throw Error('예약 삭제를 확인하지 못했습니다. 운영 보드에서 광고 상태와 남은 예약을 확인하세요.');
    }
    setStatus((product.productName??product.productId)+' 예약 삭제 완료 · 그룹과 소재 OFF');
    setResults([]);
   }finally{
    if(live.current){setRemoval(null);refreshSchedule();setRefresh(n=>n+1);}
   }
  });
 }
 function prepare(){
  if(!services||locked||invalidSelection||!chosen.length)return;
  void run(async()=>{
   setResults([]);
   const overrides=new Map<string,ProductSettings>();
   const keywords=new Map<string,string>();
   for(const p of chosen){
    const original=profiles.find(s=>s.selected&&key(s)===key(p));
    if(!original)throw Error('상품별 저장 입찰 설정을 먼저 선택해 주세요.');
    const changed=drafts.get(key(p));
    if(changed?.keyword!==undefined)keywords.set(key(p),changed.keyword);
    if(changed)overrides.set(key(p),override(original,changed));
   }
   const plan=await reviewReservations({identity,connectionId,products:chosen,period:reservationPeriod(dates),overrides,keywords,services,current:()=>live.current});
   if(live.current)setReview(plan);
  });
 }
 function confirm(){
  if(!services||!review||pending.current)return;
  void run(async()=>{
   try{
    const outcomes=await registerReservations({identity,review,services,current:()=>live.current,progress:value=>{if(live.current)setStatus(value);},results:value=>{if(live.current)setResults(value);}});
    if(live.current){
     setStatus(outcomes.filter(x=>x.status==='reserved').length+'개 상품 예약 등록 완료');
     setDrafts(old=>{const next=new Map(old);for(const item of outcomes)if(item.status==='reserved')next.delete(key(item.product));return next;});
    }
   }finally{if(live.current){setReview(null);refreshSchedule();setRefresh(n=>n+1);}}
  });
 }
 const input=(title:string,field:keyof Bid,min:number,step:number,max:number)=>{
  const stored=profile?.settings;
  const value=draft?.values[field]??(field==='pcRank'?stored?.windows[0]?.pcRank:stored?.[field]);
  return <label>{title}<input type="number" min={min} step={step} max={max} required value={value||''} onChange={e=>edit(field,Number(e.currentTarget.value))}/></label>;
 };
 const fields=(tag:'시작'|'종료',date:keyof ReservationDates,time:keyof ReservationDates)=><div className="wc-fields">
  <label>{tag} 날짜<input type="date" value={dates[date]} onChange={e=>change(date,e.target.value)}/></label>
  <label>{tag} 시각<input type="time" value={dates[time]} onChange={e=>change(time,e.target.value)}/></label>
 </div>;
 const weekdayActive=(date:string)=>date>=dates.startDate&&date<=dates.endDate&&!(date===dates.endDate&&dates.endTime==='00:00');
 const range=days.map(date=>date.slice(5).replace('-','.'));
 const scheduled=all.filter(p=>active(p).length>0);
 const move=(step:number)=>setWeekStart(iso(stamp(days[0])+step*7*day));
 const showActions=(name:'manage'|'advanced')=>{setPanel(panel===name?null:name);if(panel===name)setRefresh(n=>n+1);};
 const targetName=selected?.productName??selected?.productId??'상품을 선택하세요';
 const rows=profile?.settings.windows??[];
 const ranks=[...new Set(rows.map(w=>w.pcRank))];
 const caps=[...new Set(rows.map(w=>w.maxBid))];
 return <section className="wc" aria-label="자동입찰 관리">
  <div className="wc-top"><div><h2>광고 예약 관리</h2><small>{loading?'상품 조회 중…':'상품 '+all.length+'개　 /　예약·실행 '+scheduled.length+'개　 /　선택 '+chosen.length+'개'}</small></div>
   <div className="wc-actions"><button type="button" disabled={locked||loading||catalogState==='loading'&&!panel} onClick={()=>{setScan(n=>n+1);setStatus('');refreshSchedule();setRefresh(n=>n+1);}}>새로고침</button>
    <button type="button" disabled={locked} aria-expanded={panel==='manage'} onClick={()=>showActions('manage')}>{panel==='manage'?'상품 관리 접기':'상품 등록·관리'}</button></div></div>
  {panel==='manage'&&management}
  <div className="wc-grid">

    <section className="wc-card">
     <div className="wc-views">
      <button type="button" aria-pressed={!showBoard} onClick={()=>{setShowBoard(false);refreshSchedule()}}>주간 시간표</button>
      {renderBoard&&<button type="button" disabled={locked} aria-pressed={showBoard} onClick={()=>setShowBoard(true)}>월간 달력 · 운영 현황</button>}
     </div>
     {showBoard&&renderBoard&&renderBoard(()=>{setShowBoard(false);refreshSchedule()})}
     <div hidden={showBoard}>
     <div className="wc-top"><h3>주간 시간표</h3><small>한국 시간 · 상품 행을 눌러 편집</small></div>
     <div className="wc-counts" aria-label="상품 상태 필터">
      {[['all','전체'],['waiting','예약 대기'],['running','운영 중'],['attention','확인 필요'],['completed','종료·중지'],['idle','예약 없음']].map(([value,title])=>
       <button type="button" key={value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{title} <b>{value==='all'?all.length:categories.filter(c=>c===value).length}</b></button>)}
     </div>
     <div className="wc-toolbar"><input type="search" value={search} placeholder="상품명 · 그룹명 검색" aria-label="상품 검색" onChange={e=>setSearch(e.target.value)}/>
      <button type="button" aria-label="이전 주" onClick={()=>move(-1)}>‹</button><b>{range[0]} – {range[6]}</b><button type="button" aria-label="다음 주" onClick={()=>move(1)}>›</button>
      <button type="button" onClick={()=>setWeekStart(iso(Date.now()+kst))}>이번 주</button>
     </div>
     {sourceWarning&&<p role="status">{sourceWarning} 조회 실패 · 불러온 상품만 표시합니다.</p>}
     {catalogState==='loading'&&!panel&&<p role="status">광고계정의 쇼핑 상품을 추가로 불러오는 중입니다.</p>}
     {catalogState==='partial'&&!panel&&<p role="status">일부 광고 상품을 확인하지 못했습니다. 새로고침으로 다시 조회하세요.</p>}
     <div className="wc-scroll"><table aria-label="상품별 주간 시간표"><thead><tr><th>상품</th>{weekdays.map((d,i)=><th key={d}>{d}<small>{range[i]}</small></th>)}</tr></thead><tbody>
      {shown.map(product=>{
       const id=key(product),registered=active(product);
       const configured=byProduct.get(id)?.some(item=>item.selected);

       const marked=focus===id;
       const phase=statesById.get(id)??'idle';
       return <tr key={id} className={marked?'wc-active':''}>
        <th><div><input type="checkbox" aria-label={(product.productName??id)+' 함께 예약'} checked={included(product)} disabled={locked} onChange={()=>toggle(product)}/>
         <button type="button" disabled={locked} onClick={()=>pick(product)} aria-pressed={marked}>{product.productName??product.productId}<small>{product.groupName??product.groupId}{!configured&&!loading?(sourceWarning.includes('저장 설정')?' · 설정 미확인':' · 설정 미등록'):''}<span className={'wc-phase wc-phase-'+phase}>{loading&&phase==='idle'?'확인 중':stateLabels[phase]}</span></small></button></div></th>
        {days.map((date,i)=>{
         const slots=registered.flatMap(p=>times(p,date,i));
         const dirty=marked&&weekdayActive(date)&&included(product);
         return <td key={date}><button type="button" disabled={locked} aria-label={(product.productName??id)+' '+date+' 일정'} className={slots.length?'wc-filled':dirty?'wc-planned':''} onClick={()=>pick(product)}>
          {slots.length?slots.map(w=><span key={w.startMinute}>{clock(w.startMinute)}<br/>{clock(w.endMinute)}</span>):dirty?<span>{date===dates.startDate?dates.startTime:'00:00'}<br/>{date===dates.endDate?dates.endTime:'24:00'}</span>:'–'}
         </button></td>;
        })}
       </tr>;
      })}
     </tbody></table></div>
     {!loading&&catalogState!=='loading'&&!shown.length&&<p>{all.length?'검색 결과가 없습니다.':'표시할 광고 상품이 없습니다.'}</p>}
     <small><i/>등록 일정　<i className="wc-pending"/>편집 중　·　여러 상품에 같은 예약을 적용하려면 행 앞에 체크하세요.</small>
     {chosen.length>1&&<div className="wc-chips">{chosen.map(p=><button type="button" key={key(p)} aria-pressed={key(p)===focus} disabled={locked} onClick={()=>setFocus(key(p))}>{p.productName??p.productId}</button>)}</div>}
     </div>
    </section>
    <section className="wc-card wc-editor" aria-label="상품 예약 및 입찰 설정">
     <header className="wc-top">
      <div><h3>예약 편집</h3><small>한국 시간 · 1회 · {chosen.length}개 상품 선택</small></div>
      <div className="wc-actions">
       {selected&&<button type="button" disabled={locked} onClick={()=>onEditSettings?.(selected)}>키워드·소재 관리</button>}
       {advanced&&chosen.length<=1&&<button type="button" disabled={locked} aria-expanded={panel==='advanced'} onClick={()=>showActions('advanced')}>{panel==='advanced'?'반복·개별 설정 접기':'반복·개별 설정'}</button>}
      </div>
     </header>
     <div className="wc-editor-layout">
      <div className="wc-product">
       <h4>상품 관리</h4>
       <div className="wc-fields"><label>상품명<select value={focus} disabled={locked} onChange={e=>{const p=all.find(a=>key(a)===e.target.value);if(p)pick(p);}}><option value="">상품 선택</option>{all.map(p=><option value={key(p)} key={key(p)}>{p.productName??p.productId} · {p.groupName}</option>)}</select></label>
      <label>대표 키워드<input type="text" disabled={locked||!profile} maxLength={100}
       placeholder={profile?'대표 키워드 입력':'저장 설정 확인 필요'}
       value={draft?.keyword??profile?.representativeKeyword??''}
       onChange={event=>{
        if(!profile)return;
        const next=new Map(drafts);
        next.set(focus,{id:profile.id,revision:profile.revision,values:draft?.values??{},keyword:event.currentTarget.value});
        setDrafts(next);setStatus('');setResults([]);
       }}/></label></div>
     <p>{selected?.campaignName}　 /　{selected?.groupName}</p>

      </div>
      <div className="wc-period">
       <h4>시작과 종료</h4>
       <fieldset disabled={locked}>
      <div className="wc-days">{weekdays.map((d,n)=><button type="button" key={d} title={days[n]+' 시작'} aria-pressed={weekdayActive(days[n])} onClick={()=>chooseDay(days[n])}>{d}</button>)}</div>
      {fields('시작','startDate','startTime')}{fields('종료','endDate','endTime')}
     </fieldset>
      </div>
      <div className="wc-bid">
       <h4>입찰 설정 <small>쇼핑검색 · PC</small></h4>
       {profile?<fieldset className="wc-fields" disabled={locked}>
      {input('PC 목표 순위','pcRank',1,1,3)}{input('1회 변경 금액 (원)','maxChange',10,10,100000)}
      {input('최소 입찰가 (원)','minBid',50,10,100000)}{input('최대 입찰가 (원)','maxBid',50,10,100000)}
      {input('일일 광고비 한도 (원)','dailyBudget',1,1,1000000000)}
     </fieldset>:!loading&&<p>선택한 상품의 입찰 설정을 먼저 등록하세요.</p>}
     {profile&&(ranks.length>1||caps.length>1||caps[0]!==profile.settings.maxBid)&&<small>기존 시간대별 순위 {ranks.join('·')}위 / 상한 {caps.map(money).join('· ')}. 수정한 항목은 모든 시간대에 적용됩니다.</small>}

      </div>
     </div>
     <div className="wc-current" aria-label="선택 상품의 기존 예약">
      {selected&&profiles.filter(p=>key(p)===focus).map(p=>({p,state:registration(p)})).filter(({state})=>state&&['waiting','running','attention','processing','completed'].includes(state.kind)).map(({p,state})=><div className="wc-top" key={p.id}>
       <span>{p.name}　·　{state?.label}{state?.nextStartAtMs?'　·　'+label(state.nextStartAtMs):''}</span>
       {services?.schedule.cancel&&state?.updatedAtMs!==undefined&&['waiting','completed'].includes(state.kind)&&<button className="wc-remove" type="button" disabled={locked||unknownRemoval.has(p.id)} onClick={()=>setRemoval({profile:p,updatedAtMs:state.updatedAtMs!,product:selected})}>{unknownRemoval.has(p.id)?'삭제 확인 필요':'예약 삭제'}</button>}
      </div>)}
     </div>
     <small>자정을 넘기면 종료 날짜를 지정하세요. 체크한 상품은 같은 일정으로 예약되며 입찰 설정은 상품별로 관리합니다.</small>
    </section>
  </div>
  {removal&&<dialog className="wc-dialog" aria-label="예약 삭제 확인" ref={removeDialog} onCancel={event=>{event.preventDefault();if(!busy)setRemoval(null);}}>
   <h3>예약 삭제 확인</h3>
   <p>{removal.product.productName??removal.product.productId} · {removal.profile.name}</p>
   <p>{removal.product.campaignName} / {removal.product.groupName}</p>
   <p>이 예약을 삭제하고 해당 광고그룹과 소재를 OFF로 변경합니다. 입찰 설정은 유지됩니다.</p>
   <div className="wc-actions"><button type="button" disabled={busy} onClick={()=>setRemoval(null)}>돌아가기</button>
   <button type="button" className="wc-remove" disabled={busy} onClick={cancelReservation}>{busy?'삭제 확인 중…':'예약 취소 및 그룹·소재 OFF'}</button></div>
  </dialog>}
  {panel==='advanced'&&advanced}
  {invalidSelection&&!loading&&<p role="alert">현재 상품 목록에 없는 선택이 있습니다. 다른 상품을 선택하세요.</p>}
  {review&&<Preview review={review} busy={busy} cancel={()=>setReview(null)} confirm={confirm} status={status}/>}
  <footer ref={bar} aria-label="편집 작업" className="wc-actions wc-save-area"><span role="status">{status||(drafts.size?'입찰 변경사항 작성 중':targetName+' · '+chosen.length+'개 상품')}</span>
   <button type="button" disabled={locked} onClick={()=>{setDrafts(new Map());setDates(defaults());setWeekStart(defaults().startDate);setStatus('');setResults([]);}}>되돌리기</button>
   <button type="button" className="board-primary" disabled={locked||!services||loading||!chosen.length||invalidSelection} onClick={prepare}>{busy?'확인 중…':'변경 내용 저장'}</button>
  </footer>
  {results.map(row=><p key={key(row.product)}>{row.product.productName} · {{reserved:'예약 등록 완료',waiting:'미요청',saved:'설정 저장 · 예약 전',unconfirmed:'결과 확인 필요'}[row.status]}</p>)}
 </section>;
}
