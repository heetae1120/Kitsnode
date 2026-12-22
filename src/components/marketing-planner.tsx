"use client";
import {ServiceChoice} from './service-choice';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {AnimatePresence,motion,useReducedMotion} from 'framer-motion';
import { useDraftPreviewStage, isDraftPreviewMode } from '@/lib/draft-preview-stage';
import {AD_KEYWORD_LABEL,AdvertisingToolNavigation} from './public-categories';
import {DiagnosisHeader} from './diagnosis-header';
import {ArrowRight,Check,TriangleAlert} from 'lucide-react';
import {FormattedNumberInput} from './formatted-number-input';
import {SellingPreparation} from './selling-preparation';
import {BeginnerProfitReport} from './beginner-profit-report';
import {useDiagnosisBack} from './use-diagnosis-back';
import {KeywordBudgetReport} from './keyword-budget-report';
import type {AdAssumptions} from './ad-plan-results';
import {AdDiagnosisCheck} from './ad-diagnosis-check';
import {PlannerCostHelp} from './planner-cost-help';
import {marketingPlan,budgetPurchaseCapacity,type MarketingPlanInput} from '@/lib/marketing-plan';
import {readOpportunityDraft,type OpportunityDraft} from '@/lib/starter-opportunity';
import {plannerExamples} from '@/lib/planner-examples';
import {plannerMarketFees} from '@/lib/planner-market-fees';
import {plannerLiveCosts} from '@/lib/planner-live-costs';
import {useDiagnosisInputGuide} from './use-diagnosis-input-guide';
import {PlayerStory} from './player-story/player-story';
import {SignalWaveBackground} from './signal-wave-background';
import './starter-field/starter-daylight.css';
import {ResumeChoice,ProgressSaveBar} from './diagnosis-progress';
import {takeSurveyHandoff} from '@/lib/quick-survey-handoff';
import {loadProgress,saveProgress,clearProgress,type SavedProgress} from '@/lib/diagnosis-progress';
import '@/app/tools/marketing-planner.css';
import '@/app/tools/diagnosis-studio.css';
import '@/app/tools/selling-diagnosis.css';

const basics=[
 ['price','판매가','원/개'],
 ['cost','상품 원가','원/개'],
 ['quantity','재고','개'],
] as const;
const extras=[
 ['packaging','포장·기타 비용','원/개'],
 ['logistics','배송·물류비','원/개'],
 ['feePercent','판매 수수료','%'],
 ['returnRate','예상 반품률','%'],
 ['creativeCost','상세페이지·썸네일 제작비','원'],
 ['certification','인증비','원'],
] as const;
type Draft={months:string;name:string;available:string;price:string;cost:string;quantity:string;feePercent:string;logistics:string;packaging:string;returnRate:string;returnHandling:string;creativeCost:string;certification:string};
const empty:Draft={months:'',name:'',available:'',price:'',cost:'',quantity:'',feePercent:'',logistics:'',packaging:'',returnRate:'',returnHandling:'',creativeCost:'',certification:''};
type StarterProgress={opportunity?:OpportunityDraft;draft:Draft;step:number;market:string;exampleFields:string[];report:{name:string;months:number;input:MarketingPlanInput;examples:string[]}|null};
const STARTER_STEPS=['판매 조건','추가 비용','진단 결과','판매 준비'];
const starterHasProgress=(p:Pick<StarterProgress,'draft'|'step'|'market'>)=>p.step>1||p.market!==''||Object.values(p.draft).some(v=>v!=='');
/** Restore only known fields of the right type from saved JSON. */
function cleanStarterProgress(raw:StarterProgress):StarterProgress|null{
 if(!raw||typeof raw!=='object')return null;
 const draft={...empty};
 for(const key of Object.keys(empty) as (keyof Draft)[]){const v=(raw.draft as Record<string,unknown>|undefined)?.[key];if(typeof v==='string')draft[key]=v.slice(0,100);}
 const r=raw.report,input=r?.input as Record<string,unknown>|undefined;
 const validInput=!!input&&typeof input==='object'&&(['price','cost','quantity','available','feePercent','logistics','packaging','returns','certification','fixed'] as const).every(k=>typeof input[k]==='number'&&Number.isFinite(input[k]));
 const report=r&&validInput&&typeof r.name==='string'&&typeof r.months==='number'?{name:r.name.slice(0,100),months:r.months,input:r.input,examples:Array.isArray(r.examples)?r.examples.filter((x):x is string=>typeof x==='string'):[]}:null;
 let step=Number.isInteger(raw.step)?Math.min(4,Math.max(1,raw.step)):1;
 if(step>=3&&!report)step=2;
 return {draft,step,opportunity:report?readOpportunityDraft(raw.opportunity,report.input):undefined,market:typeof raw.market==='string'?raw.market.slice(0,40):'',exampleFields:Array.isArray(raw.exampleFields)?raw.exampleFields.filter((x):x is string=>typeof x==='string'):[],report};
}
const sampleInput:MarketingPlanInput={price:30000,cost:12000,quantity:100,available:3000000,feePercent:5,logistics:3000,packaging:1000,returns:0,certification:0,fixed:0};
const previewReport={name:'미리보기 예시',months:3,input:sampleInput,result:marketingPlan(sampleInput),examples:[]};
const money=(value:number)=>`${Math.round(value).toLocaleString('ko-KR')}원`;
const enteredNumber=(value:string)=>value!==''&&Number.isFinite(Number(value))?Number(value):null;
export function MarketingPlanner({mode:initialMode,adCheckRoute=false}:{mode?:'starter'|'player';adCheckRoute?:boolean}){
 const [selectedMode,setSelectedMode]=useState<'starter'|'player'|null>(initialMode??null);
 const [showPlayerIntro,setShowPlayerIntro]=useState(initialMode==='player');
 const [adCheck,setAdCheck]=useState(false);
 const showAdCheck=adCheck||adCheckRoute;
 const adCheckInput=useRef<HTMLInputElement>(null);
 const [keywordInput,setKeywordInput]=useState('');
 const [adKeyword,setAdKeyword]=useState('');
 const [adAssumptions]=useState(()=>new Map<string,AdAssumptions>());
 const [returnToGoal,setReturnToGoal]=useState(false);
 const stickySummary=useRef<HTMLDivElement>(null);
 const [goalOpen,setGoalOpen]=useState(false);
 const mode=selectedMode??'starter';
 const [draft,setDraft]=useState<Draft>(empty);
 const surveyDraft=useRef<Draft|null>(null);
 const [step,setStep]=useState(1);
 const [market,setMarket]=useState('');
 const [opportunity,setOpportunity]=useState<OpportunityDraft>();
 const [pending,setPending]=useState<SavedProgress<StarterProgress>|null>(null);
 const [progressReady,setProgressReady]=useState(false);
 const [savedAt,setSavedAt]=useState<string|null>(null);
 const [saveFailed,setSaveFailed]=useState(false);
 const [transfer,setTransfer]=useState<{record:import('@/lib/diagnosis-document').DiagnosisDocument;resume:boolean}>();
 useEffect(()=>{
  if(initialMode!=='starter')return;
  try{
   const raw=sessionStorage.getItem('starter-transfer');
   const survey=takeSurveyHandoff('starter');
   if(!raw){
    // Resume always takes the saved draft. Only a fresh start uses the survey.
    if(survey){
     surveyDraft.current={...empty,name:survey.item,price:survey.price?.toString()??''};
     setDraft(surveyDraft.current);
    }
    if(!isDraftPreviewMode()){
     const saved=loadProgress<StarterProgress>('starter');
     const clean=saved&&cleanStarterProgress(saved.data);
     if(saved&&clean&&starterHasProgress(clean))setPending({...saved,data:clean});else if(saved)clearProgress('starter');
    }
    setProgressReady(true);
    return;
   }
   setProgressReady(true);
   sessionStorage.removeItem('starter-transfer');
   const item=JSON.parse(raw) as {record:import('@/lib/diagnosis-document').DiagnosisDocument;resume:boolean;at:number},r=item.record,data=r?.starter;
   if(!data||Date.now()-item.at>1800000)return;
   const input=data.input;
   setDraft({...Object.fromEntries(Object.keys(empty).map(key=>[key,String(input[key as keyof MarketingPlanInput]??'')])),name:r.name,months:r.months>0?String(r.months):'',creativeCost:String(input.fixed),returnHandling:input.returnRate===0?'':String(input.returnHandling??'')} as Draft);
   const keepExamples=item.resume||!!data.finance;
   setMarket(data.platform);setExampleFields(keepExamples?data.examples:[]);setTransfer(item);
   if(!keepExamples&&data.examples.length)setDraft(prev=>({...prev,...Object.fromEntries(data.examples.map(k=>[k,'']))}));
   if(item.resume){setReport({name:r.name,input,months:r.months,result:marketingPlan(input),examples:data.examples});setStep(3);}
  }catch{setError('진단 조건을 복원하지 못했습니다.');}
 },[initialMode]);
 const [direction,setDirection]=useState(1);
 const reducedMotion=useReducedMotion();
 const [error,setError]=useState('');
 const [invalidField,setInvalidField]=useState<keyof Draft|'market'|null>(null);
 const [report,setReport]=useState<{name:string;months:number;input:MarketingPlanInput;result:ReturnType<typeof marketingPlan>;examples:string[]}|null>(null);
 const focus=useRef<HTMLElement>(null);
 const choiceHeading=useRef<HTMLHeadingElement>(null);
 const goalDialog=useRef<HTMLDialogElement>(null);
 const goalContinuation=useRef<(()=>void)|null>(null);
 useEffect(()=>{if(goalOpen)goalDialog.current?.querySelector<HTMLInputElement>('#mp-months')?.focus();},[goalOpen]);
 const guideRoot=useRef<HTMLDivElement>(null);
 const guideMessage=useDiagnosisInputGuide(guideRoot,selectedMode!==null&&!showPlayerIntro,JSON.stringify([draft,step,market]),mode==='starter');
 const previewStage = useDraftPreviewStage(initialMode === 'player' ? '/tools/player/' : '/tools/');
 useEffect(()=>{if(previewStage&&previewStage!=='choice'){const n=previewStage==='3-keywords'?3:Number(previewStage);if(n>=3)setReport(previewReport);setStep(n);}},[previewStage]);
 const update=(key:keyof Draft,value:string)=>{setDraft(previous=>({...previous,[key]:value}));setExampleFields(keys=>keys.filter(field=>field!==key));setError('');setInvalidField(null);};
 const basicReady=basics.every(([key])=>draft[key]!==''&&Number.isFinite(Number(draft[key]))&&Number(draft[key])>=0)&&Number(draft.price)>0&&Number.isSafeInteger(Number(draft.quantity))&&Number(draft.quantity)>0;
 const hasBudget=draft.available!=='';
 const purchaseCapacity=hasBudget&&draft.cost!==''?budgetPurchaseCapacity(Number(draft.available),Number(draft.cost)):null;
 const costReady=draft.cost!==''&&draft.quantity!==''&&Number.isSafeInteger(Number(draft.quantity))&&Number(draft.quantity)>0;
 const stockCost=costReady?Number(draft.cost)*Number(draft.quantity):null;
 let live:ReturnType<typeof plannerLiveCosts>|null=null;
 if(basicReady&&(mode!=='starter'||(extras.every(([k])=>draft[k]!=='')&&(!Number(draft.returnRate)||draft.returnHandling!=='')))){try{live=plannerLiveCosts({price:Number(draft.price),cost:Number(draft.cost),quantity:Number(draft.quantity),available:Number(draft.available),feePercent:Number(draft.feePercent),logistics:Number(draft.logistics),packaging:Number(draft.packaging),returnRate:Number(draft.returnRate),returnHandling:Number(draft.returnRate)>0?Number(draft.returnHandling):0,fixed:Number(draft.creativeCost)+Number(draft.certification)});}catch{}}
 const [exampleFields,setExampleFields]=useState<string[]>([]);
 const progressOn=initialMode==='starter'&&!previewStage&&progressReady&&!pending&&!isDraftPreviewMode();
 function saveStarterNow(){
  const data:StarterProgress={draft,step,opportunity,market,exampleFields,report:report?{name:report.name,months:report.months,input:report.input,examples:report.examples}:null};
  if(!starterHasProgress(data))return;
  const at=saveProgress('starter',data,{step:STARTER_STEPS[step-1]??'',name:(report?.name??draft.name).trim()});
  if(at){setSavedAt(at);setSaveFailed(false);}else setSaveFailed(true);
 }
 const saveRef=useRef(saveStarterNow);saveRef.current=saveStarterNow;
 useEffect(()=>{if(!progressOn||(draft===surveyDraft.current&&step===1&&!market))return;const t=setTimeout(()=>saveRef.current(),400);return ()=>clearTimeout(t);},[progressOn,draft,step,market,exampleFields,report,opportunity]);
 function resumeStarter(p:SavedProgress<StarterProgress>){
  const d=p.data;
  setOpportunity(d.opportunity);setDraft(d.draft);setMarket(d.market);setExampleFields(d.exampleFields);
  if(d.report)setReport({...d.report,result:marketingPlan(d.report.input)});
  setSavedAt(p.savedAt);setPending(null);setDirection(1);setStep(d.step);
  requestAnimationFrame(()=>{focus.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});
 }
 function restartStarter(){
  setOpportunity(undefined);clearProgress('starter');setPending(null);setSavedAt(null);setDraft(surveyDraft.current??empty);setMarket('');setExampleFields([]);setReport(null);setStep(1);
  requestAnimationFrame(()=>{focus.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});
 }
 function applyExamples(){
  const examples={...plannerExamples,creativeCost:'0',certification:'0'};
  const keys=(Object.keys(examples) as (keyof typeof examples)[]).filter(key=>draft[key]===''&&(key!=='returnHandling'||draft.returnRate===''||Number(draft.returnRate)>0));
  setDraft({...draft,...Object.fromEntries(keys.map(key=>[key,examples[key]]))});
  if(!market)setMarket('other');
  setExampleFields(previous=>[...new Set([...previous,...keys])]);
  setError('');setInvalidField(null);
 }
 const returnCostMissing=Number(draft.returnRate)>0&&draft.returnHandling==='';
 const canFillExamples=extras.some(([key])=>draft[key]==='')||returnCostMissing;
 const exampleLabel=(key:keyof Draft)=>mode==='starter'&&exampleFields.includes(key)?<small className="sd-example-label">참고값</small>:null;
 const overBudget=hasBudget&&stockCost!==null&&stockCost>Number(draft.available);
 function move(next:number){if(next===3)setReturnToGoal(step===4);setDirection(next>step?1:-1);setStep(next);setError('');setInvalidField(null);requestAnimationFrame(()=>{focus.current?.focus({preventScroll:true});const target=next===3?(focus.current?.querySelector('.mp-scroll-card')??focus.current):focus.current;target?.scrollIntoView({behavior:reducedMotion?'instant':'smooth',block:'start'});});}
 function validationError(field:keyof Draft|'market',message:string){
  setError(message);
  setInvalidField(field);
  requestAnimationFrame(()=>{
   const input=field==='market'?focus.current?.querySelector<HTMLElement>('.mp-market-options button'):document.getElementById('mp-'+field);
   input?.focus();
  });
 }
 function inputStatus(field:keyof Draft){
  const help=field==='name'||field==='months'?'':`mp-help-${field}`;
  const errorId=invalidField===field?(field==='months'?'mp-month-error':'mp-form-error'):'';
  return {'aria-invalid':invalidField===field||undefined,'aria-describedby':[help,field==='quantity'?'mp-quantity-capacity':'',field==='creativeCost'||field==='certification'? `mp-unit-${field}` :'',errorId].filter(Boolean).join(' ')||undefined};
 }
 function submit(event:FormEvent){
  event.preventDefault();
  if(step===1){
   if(!draft.name.trim()){validationError('name','상품명을 입력해 주세요.');return;}
   if(!hasBudget||!Number.isFinite(Number(draft.available))||Number(draft.available)<0){validationError('available','총예산을 0원 이상으로 입력해 주세요.');return;}
   if(!basicReady){
    const price=enteredNumber(draft.price),cost=enteredNumber(draft.cost);
    if(price===null||price<=0)validationError('price','판매가를 0원보다 크게 입력해 주세요.');
    else if(cost===null||cost<0)validationError('cost','상품 원가를 0원 이상으로 입력해 주세요.');
    else validationError('quantity','재고를 1개 이상의 정수로 입력해 주세요.');
    return;
   }
   move(2);return;
  }
  if(mode!=='starter'&&!market){validationError('market','판매 플랫폼을 선택해 주세요. 직접 입력하려면 ‘그 외’를 선택하세요.');return;}
  const missingCost=extras.find(([key])=>draft[key]==='');
  if(missingCost){validationError(missingCost[0],`‘${missingCost[1]}’ 항목을 입력해 주세요. 해당 비용이 없으면 0을 입력하세요.`);return;}
  if(returnCostMissing){validationError('returnHandling','반품 1건당 처리비를 입력해 주세요.');return;}
  if(!live){setError('금액을 다시 확인해 주세요. 수수료와 반품률은 0~100%로 입력하세요.');return;}
  try{
   goalDialog.current?.close();setGoalOpen(false);
   const input:MarketingPlanInput={price:Number(draft.price),cost:Number(draft.cost),quantity:Number(draft.quantity),available:Number(draft.available),feePercent:Number(draft.feePercent),logistics:Number(draft.logistics),packaging:Number(draft.packaging),returns:live.returns,returnRate:Number(draft.returnRate),returnHandling:Number(draft.returnRate)>0?Number(draft.returnHandling):0,certification:Number(draft.certification??0),fixed:Number(draft.creativeCost)};
   if(mode==='starter'&&opportunity)setOpportunity({...opportunity,full:false,term:report?.name===draft.name.trim()?opportunity.term:''});
   setTransfer(old=>old?{...old,resume:false}:old);setReport({name:draft.name.trim(),months:mode==='starter'&&Number.isInteger(+draft.months)&&+draft.months>0&&+draft.months<=120?+draft.months:0,input,result:marketingPlan(input),examples:exampleFields.filter(key=>key!=='returnHandling'||Number(draft.returnRate)>0)});move(3);
  }catch(e){setError(e instanceof Error?e.message:'입력값을 확인해 주세요.');}
 }

 function requestMonths(proceed:()=>void){
  goalContinuation.current=proceed;setError('');setInvalidField(null);setGoalOpen(true);goalDialog.current?.showModal();
 }
 function confirmMonths(event:FormEvent){
  event.preventDefault();const months=Number(draft.months);
  if(!Number.isSafeInteger(months)||months<1||months>120){validationError('months','판매 기간은 1~120개월 사이의 정수로 입력해 주세요.');return;}
  setReport(previous=>previous?{...previous,months}:previous);setError('');
  const proceed=goalContinuation.current;goalContinuation.current=null;
  goalDialog.current?.close();setGoalOpen(false);proceed?.();
 }
 function chooseMode(next:'starter'|'player'){
  setSelectedMode(next);setShowPlayerIntro(next==='player');setDraft(empty);setStep(1);setMarket('');setReport(null);setExampleFields([]);setError('');setInvalidField(null);
  requestAnimationFrame(()=>{focus.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});
 }
 function backToChoice(){
  setSelectedMode(null);setShowPlayerIntro(false);
  requestAnimationFrame(()=>{choiceHeading.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});
 }
 function openAdCheck(productName?:string){
  if(productName!==undefined)setKeywordInput(productName);
  setAdKeyword(productName?.trim()??'');setSelectedMode(null);setShowPlayerIntro(false);
  if(initialMode)setAdCheck(true);
  else {
   const url=new URL(window.location.href);
   url.searchParams.set('view','ad-check');
   url.hash='';
   window.history.pushState(null,'',url);
  }
 }
 useEffect(()=>{
  if(!showAdCheck)return;
  window.scrollTo({top:0,behavior:'instant'});
  adCheckInput.current?.focus({preventScroll:true});
 },[showAdCheck]);
 function editSales(){
  closeAdCheck();setSelectedMode("starter");move(1);
 }
 function closeAdCheck(){
  setAdCheck(false);setAdKeyword('');
  if(report){setSelectedMode(initialMode??'starter');setStep(3);setReturnToGoal(true);}
  if(adCheckRoute){
   const url=new URL(window.location.href);
   url.searchParams.delete('view');
   window.history.replaceState(null,'',url);
  }
  requestAnimationFrame(()=>choiceHeading.current?.focus());
 }
 useDiagnosisBack(showAdCheck||selectedMode!==null,()=>{
  if(showAdCheck){
   if(adKeyword){setAdKeyword('');document.getElementById('ds-ad-keyword')?.focus();}
   else closeAdCheck();
   return;
  }
  if(step>1){move(step-1);return;}
  if(selectedMode==='player'&&!showPlayerIntro){setShowPlayerIntro(true);return;}
  backToChoice();
 },!previewStage);
 useEffect(()=>{
  const bar=stickySummary.current;
  const shell=bar?.parentElement;
  if(!bar||!shell)return;
  const sync=()=>shell.style.setProperty('--ds-sticky-offset',bar.offsetHeight+16+'px');
  sync();
  const observer=new ResizeObserver(sync);
  observer.observe(bar);
  return ()=>observer.disconnect();
 },[selectedMode,showPlayerIntro,previewStage]);
 if(showAdCheck)return <div className="finance-dashboard mp-shell diagnosis-studio ds-flow ds-ad-check">
  <DiagnosisHeader active="keywords"/>
  <main className="mp-main">
   <button type="button" className="mp-secondary" onClick={closeAdCheck}>{report?'판매 계획으로 돌아가기':'이전 · 진단 메뉴'}</button>
   <h1>{AD_KEYWORD_LABEL}</h1>
   <AdvertisingToolNavigation active="ad-check"/>
   <AdDiagnosisCheck assumptions={adAssumptions} current={report&&!previewStage?{
    name:report.name,
    price:report.input.price,
    productCost:report.input.cost,
    unitCost:report.result.reserved/report.input.quantity,
    margin:report.result.profitRoom/report.input.quantity,
    assumptions:adAssumptions, edit:editSales, quantity:report.input.quantity, months:report.months, contribution:report.result.margin,
    profit:report.result.profitRoom, cashRoom:report.result.cashRoom,
    examples:report.examples.length>0,
   }:null} onImport={name=>{setKeywordInput(name);setAdKeyword(name);}} onStart={editSales}>{diagnosis=><>
   <form className="ds-ad-check-form" onSubmit={event=>{
    event.preventDefault();
    const keyword=keywordInput.trim();
    if(!keyword)return;
    setAdKeyword(keyword);
    requestAnimationFrame(()=>{
     const results=document.getElementById('ds-keyword-cost-results');
     results?.focus({preventScroll:true});
     results?.scrollIntoView({behavior:'instant',block:'start'});
    });
   }}>
    <label htmlFor="ds-ad-keyword">키워드를 입력하세요</label>
    <div><input id="ds-ad-keyword" ref={adCheckInput} placeholder="고객이 검색할 만한 키워드를 입력하세요." required maxLength={100} value={keywordInput} onChange={event=>setKeywordInput(event.target.value)}/><button type="submit" className="mp-primary" disabled={!keywordInput.trim()}>키워드 분석하기</button></div>
   </form>
   {adKeyword&&<article className="mp-story"><KeywordBudgetReport key={JSON.stringify([adKeyword,diagnosis?.name,diagnosis?.quantity,diagnosis?.profit])} productName={adKeyword} keywordOnly diagnosis={diagnosis}/></article>}
   </>}</AdDiagnosisCheck>
  </main>
 </div>;
 if(pending&&initialMode==='starter'&&!previewStage)return <div className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis" data-starter-flow="" data-diagnosis-stage="resume">
  <DiagnosisHeader mode="starter" onChoose={()=>{window.location.assign((process.env.NEXT_PUBLIC_BASE_PATH||'')+'/tools/');}}/>
  <main className="mp-main"><ResumeChoice className="mp-resume" title="STARTER" nameLabel="상품명" step={pending.step} name={pending.name} savedAt={pending.savedAt} onResume={()=>resumeStarter(pending)} onRestart={restartStarter}/></main>
 </div>;
 if(selectedMode===null&&(!previewStage||previewStage==='choice'))return <ServiceChoice headingRef={choiceHeading}/>;
 if(selectedMode==='player'&&showPlayerIntro&&!previewStage){
  return <div className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis" data-kn="" data-kn-player=""><DiagnosisHeader mode="player" onChoose={backToChoice}/><PlayerStory onStart={()=>{setShowPlayerIntro(false);requestAnimationFrame(()=>{focus.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});}}/></div>;
 }
 const completedReport=step>=3?report:null;
 const summaryInput=completedReport?.input;
 const price=summaryInput?.price??enteredNumber(draft.price);
 const originalCost=summaryInput?.cost??enteredNumber(draft.cost);
 const quantity=summaryInput?.quantity??enteredNumber(draft.quantity);
 const budget=summaryInput?.available??enteredNumber(draft.available);
 const unitCost=completedReport
  ?completedReport.result.variable+completedReport.result.fixed/completedReport.input.quantity
  :live?.unitCost??(step===1?originalCost:null);
 const unitProfit=mode==='starter'&&!completedReport&&step===1?null:price!==null&&unitCost!==null?price-unitCost:null;
 const itemName=completedReport?.name??draft.name.trim();
 const hasLoss=unitProfit!==null&&unitProfit<0;
 function signalFraction(){
  if(step>=3)return 1;
  if(step===1){
   return [draft.name.trim(),budget!==null&&budget>=0,price!==null&&price>0,
    originalCost!==null&&originalCost>=0,quantity!==null&&Number.isSafeInteger(quantity)&&quantity>0].filter(Boolean).length/5;
  }
  const checks=extras.map(([key])=>{
   const value=enteredNumber(draft[key]);
   return value!==null&&value>=0&&(!(key==='feePercent'||key==='returnRate')||value<=100);
  });
  if(mode!=='starter')checks.push(Boolean(market));
  if(Number(draft.returnRate)>0)checks.push((enteredNumber(draft.returnHandling)??-1)>=0);
  return checks.filter(Boolean).length/checks.length;
 }
 return <div ref={guideRoot} className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis" data-kn={mode==='player'?'':undefined} data-kn-player={mode==='player'?'':undefined} data-starter-flow={mode==='starter'?'':undefined} data-preview-stage={step===3&&report&&previewStage==='3-keywords'?'3-keywords':String(step)} data-diagnosis-stage={step}>
  {mode==='starter'&&<SignalWaveBackground step={Math.min(step,3)} steps={3} fraction={signalFraction()} quiet={step>=3}/>}
  <div className="ds-sticky-summary" ref={stickySummary}>
  <DiagnosisHeader mode={mode} onChoose={()=>{setSelectedMode(null);requestAnimationFrame(()=>{choiceHeading.current?.focus({preventScroll:true});window.scrollTo({top:0,behavior:'instant'});});}}/>
  {step<3&&<aside className={`mp-live-bar ${hasLoss?'is-loss':''}`} aria-label="실시간 상품 손익" aria-live="polite">
   <div className="mp-live-values">
    <span className="ds-live-item">상품명<b title={itemName||undefined}>{itemName||'—'}</b></span>
    <span>판매가<b>{price===null?'—':money(price)}</b></span>
    <span>{mode==='starter'&&step>=2?'개당 총비용':'원가'}<b>{unitCost===null?'—':money(unitCost)}</b>{step>=2&&unitCost!==null&&originalCost!==null&&unitCost>originalCost&&<small className="ds-live-cost-delta">추가 비용 +{money(Math.max(0,unitCost-originalCost))}</small>}</span>
    <span>재고<b>{quantity===null?'—':quantity.toLocaleString('ko-KR')+'개'}</b></span>
    <span>예산<b>{budget===null?'—':money(budget)}</b></span>
    <span>개당 이익<b className={unitProfit===null?undefined:hasLoss?'mp-negative':unitProfit>0?'ds-profit-positive':'mp-neutral'}>{unitProfit===null?'—':money(unitProfit)}</b></span>
   </div>
   {unitProfit!==null&&hasLoss&&<p role="alert"><TriangleAlert size={16}/>판매할 때마다 손실이 예상돼요.</p>}
  </aside>}
  </div>
  <main className="mp-main">
   {step<=3&&<ol className="mp-steps" aria-label="분석 진행 단계">{['판매 조건','추가 비용','진단 결과'].map((label,index)=><li key={label} aria-current={step===index+1?'step':undefined} data-complete={step>index+1||undefined}><span className="mp-step-number" aria-hidden="true">{step>index+1?<Check size={24}/>:index+1}</span><b>{label}</b></li>)}</ol>}
   {initialMode==='starter'&&!previewStage&&<ProgressSaveBar className="mp-savebar" savedAt={savedAt} failed={saveFailed} onSave={saveStarterNow}/>}
   <section ref={focus} tabIndex={-1} className={`mp-workspace ${step===3&&mode==='starter'?'op-workspace':step>=3?'mp-workspace-report':'mp-ipad'}`} aria-label={step>=3?'수익성 평가 보고서':'수익성 분석 입력'}>
    {step<3&&<span className="mp-ipad-camera" aria-hidden="true"/>}
    {step<3?<AnimatePresence mode="wait" initial={false} custom={direction}><motion.form key={step} custom={direction} initial="enter" animate="center" exit="leave" variants={{enter:(d:number)=>({x:reducedMotion?0:d*80,opacity:reducedMotion?1:0,filter:reducedMotion?'none':'blur(4px)'}),center:{x:0,opacity:1,filter:'blur(0px)'},leave:(d:number)=>({x:reducedMotion?0:-d*60,opacity:reducedMotion?1:0,filter:reducedMotion?'none':'blur(3px)',pointerEvents:'none' as const})}} transition={{duration:reducedMotion?0:0.17,ease:[0.22,1,0.36,1]}} onSubmit={submit} noValidate>
     <div className="mp-section-heading"><div><motion.h1 initial={reducedMotion?false:{opacity:.65,y:7}} animate={{opacity:1,y:0}} transition={{duration:reducedMotion?0:.23,ease:[.22,1,.36,1]}}>{step===1?'어떤 상품을 판매하시나요?':'판매에 드는 비용을 입력해 주세요.'}</motion.h1>
       {step===2&&<p>{mode==='starter'
        ? '참고값은 빈칸에만 들어가요. 비용이 없는 항목은 0을 입력하세요.'
        : '금액을 모르면 ‘참고값 적용’을 눌러 비어 있는 비용칸을 한꺼번에 채우세요.'}</p>}
      </div>
      {step===2&&<button type="button" className="mp-secondary sd-apply-examples" onClick={applyExamples} disabled={mode==='starter'&&!canFillExamples}>
       {mode==='starter'?'참고값 넣기':'참고값 적용'}
      </button>}
     </div>
     {step===1&&<>
      <div className="ds-product-capital">{mode==='starter'?<div className="mp-field"><div className="mp-field-label"><label htmlFor="mp-name">상품명</label></div><div className="mp-input-wrap"><input id="mp-name" {...inputStatus('name')} value={draft.name} onChange={event=>update('name',event.target.value)} placeholder="예: 가습기" required maxLength={100}/></div></div>:<label className="mp-name">상품명<input id="mp-name" {...inputStatus('name')} value={draft.name} onChange={event=>update('name',event.target.value)} placeholder="예: 가습기" required maxLength={100}/></label>}
      <div className="mp-plan-row mp-plan-budget-only">
       <div className="mp-budget-input"><div className="mp-field"><div className="mp-field-label"><label htmlFor="mp-available">총예산</label><PlannerCostHelp field="available" label="총예산"/></div><div className="mp-input-wrap"><FormattedNumberInput {...inputStatus('available')} id="mp-available" required value={draft.available} onValueChange={value=>update('available',value)} placeholder="금액 입력"/><span>원</span></div></div></div>
      </div></div>
     </>}
     <div className="ds-input-group">{step===1&&<h2 className="sd-input-heading">가격과 재고</h2>}<div className={`mp-fields ${step===1?'mp-fields-basic':''}`}>
      {(step===1?basics:extras).map(([key,label,unit])=><div className={`mp-field ${key==='feePercent'?'mp-fee-field':''}`} key={key} data-guide-field={key==='feePercent'?'판매 수수료':undefined} data-guide-complete={key==='feePercent'?Boolean((mode==='starter'||market)&&draft.feePercent!==''):undefined}>
       <div className="mp-field-label"><label htmlFor={`mp-${key}`}>{label}</label><PlannerCostHelp manual={mode==='starter'} field={key} label={label}/>{exampleLabel(key)}</div>
       {key==='feePercent'&&mode!=='starter'&&<div className="mp-fee-control"><div className="mp-market-options" role="group" aria-label="판매 플랫폼" aria-describedby={invalidField==='market'?'mp-form-error':undefined}>{plannerMarketFees.map(item=><button type="button" key={item.id} aria-pressed={market===item.id} onClick={()=>{setMarket(item.id);update('feePercent',item.rate);setExampleFields(keys=>[...new Set([...keys,'feePercent'])]);}}><span className={`mp-market-icon mp-market-${item.id}`} aria-hidden="true">{item.id==='coupang'?<img src={(process.env.NEXT_PUBLIC_BASE_PATH||'')+'/brand/coupang-official.jpg'} width={72} height={72} alt=""/>:item.mark}</span><b>{item.name}</b></button>)}<button type="button" aria-pressed={market==='other'} onClick={()=>{setMarket('other');update('feePercent','');}}><span className="mp-market-icon" aria-hidden="true">+</span><b>그 외</b></button></div><div className="mp-input-wrap"><FormattedNumberInput id="mp-feePercent" required {...inputStatus('feePercent')} value={draft.feePercent} readOnly={market!=='other'} onValueChange={value=>update('feePercent',value)} placeholder="수수료"/><span>%</span></div></div>}
       {(mode==='starter'||key!=='feePercent')&&key!=='creativeCost'&&key!=='certification'&&<div className="mp-input-wrap"><FormattedNumberInput id={`mp-${key}`} inputMode={mode==='starter'&&key==='quantity'?'numeric':undefined} required {...inputStatus(key)} value={draft[key]} onValueChange={value=>update(key,value)} placeholder={key==='quantity'?'수량 입력':unit==='%'?'비율 입력':'금액 입력'}/><span>{unit}</span></div>}
       {(key==='creativeCost'||key==='certification')&&<div className="mp-creative-input-row">
        <div className="mp-input-wrap"><FormattedNumberInput id={`mp-${key}`} required {...inputStatus(key)} value={draft[key]} onValueChange={value=>update(key,value)} placeholder={key==='creativeCost'?'총 제작비 입력':'총 인증비 입력'}/><span>원</span></div>
        <output id={`mp-unit-${key}`} htmlFor={`mp-${key} mp-quantity`} aria-live="polite"><span>상품 1개당 {key==='creativeCost'?'제작비':'인증비'}</span><b>{draft[key]!==''&&Number(draft.quantity)>0?money(Number(draft[key])/Number(draft.quantity)):'—'}<small> / 개</small></b></output>
       </div>}
       {key==='quantity'&&<p id="mp-quantity-capacity" className="mp-quantity-capacity" aria-live="polite">{purchaseCapacity!==null?<>예산으로 최대 <b>{purchaseCapacity.toLocaleString('ko-KR')}개</b> 구매 가능<small>상품 원가만 반영</small></>:draft.cost!==''&&Number(draft.cost)===0?'원가가 0원이면 구매 가능 수량을 계산할 수 없어요.':null}</p>}
       {key==='returnRate'&&Number(draft.returnRate)>0&&<div className="mp-field sd-return-handling"><div className="mp-field-label"><label htmlFor="mp-returnHandling">반품 한 건 처리비</label><PlannerCostHelp manual={mode==='starter'} field="returnHandling" label="반품 한 건 처리비"/>{exampleLabel("returnHandling")}</div><div className="mp-input-wrap"><FormattedNumberInput {...inputStatus('returnHandling')} id="mp-returnHandling" required value={draft.returnHandling} onValueChange={value=>update('returnHandling',value)} placeholder="처리비 입력"/><span>원/건</span></div><p>개당 반품 비용: {returnCostMissing?'처리비 입력 필요':money(Number(draft.returnRate)*Number(draft.returnHandling)/100)}</p></div>}
      </div>)}
     </div>
     </div>
     {guideMessage&&!guideMessage.startsWith('다음 입력:')&&<p className="sd-form-tip" role="status">{guideMessage}</p>}
     {step===1&&overBudget&&<p className="mp-error" role="alert">재고를 모두 구매하면 예산을 초과해요.</p>}
     {error&&<p id="mp-form-error" className="mp-error" role="alert">{error}</p>}
     <div className="mp-actions">{step===2&&<button type="button" className="mp-secondary" onClick={()=>move(1)}>이전 단계</button>}<button type="submit" className="mp-primary">{step===1?'다음: 추가 비용':mode==='starter'?'예상 수익 확인':'진단 결과 보기'}<ArrowRight size={17}/></button></div>
    </motion.form></AnimatePresence>:report&&(step===4?<SellingPreparation quantity={report.input.quantity} months={report.months} onBack={()=>move(3)}/>:<BeginnerProfitReport onPriceChange={price=>{
      const input={...report.input,price};
      update('price',String(price));
      setReport({...report,input,result:marketingPlan(input)});
    }} draft={opportunity} onProgress={setOpportunity} platform={market} seed={transfer?.record} starter={mode==='starter'} key={previewStage||'visitor'} initialAdIntro={transfer?.resume||previewStage==='3-keywords'} initialSlide={returnToGoal?2:0} onAdCheck={openAdCheck} onRequestMonths={requestMonths} name={report.name} months={report.months} onMonthsChange={months=>{update('months',String(months));setReport(previous=>previous?{...previous,months}:previous);}} input={report.input} exampleFields={report.examples} onEdit={record=>{if(record)setTransfer({record,resume:false});move(2);}}/>)}
    {step<3&&<span className="mp-ipad-home" aria-hidden="true"/>}
   </section>
  </main>
  <dialog ref={goalDialog} className="mp-goal-dialog ds-goal-overlay" aria-labelledby="mp-goal-title" onClose={()=>setGoalOpen(false)} onClick={event=>{if(event.target===event.currentTarget)goalDialog.current?.close();}}><AnimatePresence>{goalOpen&&<motion.form key="goal" initial={reducedMotion?false:{opacity:0,y:36,scale:.97}} animate={{opacity:1,y:0,scale:1}} transition={{duration:reducedMotion?0:.45,ease:[.22,1,.36,1]}} onSubmit={confirmMonths} noValidate><h2 id="mp-goal-title">{report&&<><strong className="ds-goal-quantity">{report.input.quantity.toLocaleString('ko-KR')}개</strong>를 </>}몇 개월 안에 판매할 계획인가요?</h2><label htmlFor="mp-months" className="ds-sr-only">판매 기간</label><div className="mp-input-wrap"><FormattedNumberInput id="mp-months" {...inputStatus('months')} value={draft.months} onValueChange={value=>update('months',value)} placeholder="예: 2" required/><span>개월</span></div>{error&&<p id="mp-month-error" className="mp-error" role="alert">{error}</p>}<button type="submit" className="mp-primary">재고 일정 보기 <ArrowRight size={20}/></button></motion.form>}</AnimatePresence></dialog>
 </div>;
}
