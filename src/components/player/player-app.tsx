'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {DiagnosisHeader} from '../diagnosis-header';
import {DiagnosisDownload} from '../diagnosis-download';
import {useDiagnosisBack} from '../use-diagnosis-back';
import {growthTarget,profitability,goalErrors,businessErrors} from '@/lib/player/analysis';
import {activeSurveyItems,cleanAnswers,type SurveyAnswers} from '@/lib/player/survey';
import {analyse,snapshot,playerDocument,takePlayerHandoff,type PlayerSnapshot} from '@/lib/player/document';
import type {MarketEvidence} from '@/lib/player/insights';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {PlayerIntro} from './player-intro';
import {SurveyIntro,SurveyFlow,SurveyDone} from './player-survey';
import {PlayerGoal,emptyGoal,goalInput,type GoalForm} from './player-goal';
import {PlayerBusiness,emptyBusiness,businessInput,type BusinessForm} from './player-business';
import {PlayerProfit,PlayerGrowth} from './player-results';
import {PlayerMarket} from './player-market';
import {PlayerAds,emptyAd,adInput,type AdForm} from './player-ads';
import {PlayerReport} from './player-report';
import {PlayerSteps} from './player-ui';
import '@/app/tools/marketing-planner.css';
import '@/app/tools/diagnosis-studio.css';
import '@/app/tools/selling-diagnosis.css';
import '@/app/tools/start/intro.css';
import '../starter-report.css';
import './player.css';

type Stage='intro'|'survey-intro'|'survey'|'survey-done'|'goal'|'business'|'profit'|'growth'|'market'|'ads'|'report';
const STEP_OF:Record<Stage,number>={intro:0,'survey-intro':1,survey:1,'survey-done':1,goal:2,business:3,profit:4,growth:4,market:4,ads:4,report:5};
const DRAFT_KEY='kitsnode-player-draft-v1';
type Draft={stage:Stage;surveyIndex:number;answers:SurveyAnswers;goal:GoalForm;business:BusinessForm;ad:AdForm;market:MarketEvidence|null};
const initial:Draft={stage:'intro',surveyIndex:0,answers:{},goal:emptyGoal,business:emptyBusiness,ad:emptyAd,market:null};

const STAGES=Object.keys(STEP_OF) as Stage[];
/** Restore only known fields with the default's type, so an old or partial draft can never break a step. */
function mergeStrings<T extends Record<string,string>>(base:T,raw:unknown):T{
 const out={...base};
 if(raw&&typeof raw==='object')for(const key of Object.keys(base) as (keyof T)[]){const v=(raw as Record<string,unknown>)[key as string];if(typeof v==='string')out[key]=v as T[keyof T];}
 return out;
}
const str=(v:number|null|undefined)=>v===null||v===undefined?'':String(v);
/** Turn a saved snapshot back into editable forms (rediagnosis and login return). */
function formsFrom(s:PlayerSnapshot):Omit<Draft,'stage'|'surveyIndex'>{
 const b=s.business;
 return {
  answers:cleanAnswers(s.answers),
  goal:{business:s.goal.business,category:s.goal.category,currentAnnual:str(s.goal.currentAnnual),basis:s.goal.basis,targetAnnual:str(s.goal.targetAnnual),months:str(s.goal.months)},
  business:{periodMonths:String(b.periodMonths),scope:b.scope,monthlySales:str(b.monthlySales),monthlyUnits:str(b.monthlyUnits),avgPrice:str(b.avgPrice),productCost:str(b.productCost),variableMode:b.variableMode,variableTotal:str(b.variableTotal),platformFee:str(b.variable.platformFee),paymentFee:str(b.variable.paymentFee),shipping:str(b.variable.shipping),packaging:str(b.variable.packaging),returns:str(b.variable.returns),adSpend:str(b.adSpend),fixedMode:b.fixedMode,fixedTotal:str(b.fixedTotal),labor:str(b.fixed.labor),rent:str(b.fixed.rent),outsourcing:str(b.fixed.outsourcing),other:str(b.fixed.other),inventory:str(b.inventory),cash:str(b.cash)},
  ad:{status:s.ad.status,spend:str(s.ad.spend),revenue:str(s.ad.revenue),orders:str(s.ad.orders),clicks:str(s.ad.clicks),cpc:str(s.ad.cpc),cvr:str(s.ad.cvr),aov:str(s.ad.aov),productRate:str(s.ad.productRate)},
  market:s.market,
 };
}

export function PlayerApp({film}:{film:boolean}){
 const router=useRouter();
 const [d,setD]=useState<Draft>(initial);
 const [restored,setRestored]=useState(false);
 const [errors,setErrors]=useState<{goal:boolean;business:boolean}>({goal:false,business:false});
 /** The report document: fixed id and date while its inputs stay the same. */
 const [doc,setDoc]=useState<DiagnosisDocument|null>(null);
 const [previous,setPrevious]=useState<{snapshot:PlayerSnapshot;createdAt:string}|null>(null);
 const root=useRef<HTMLDivElement>(null);

 // Restore: a rediagnosis or login hand-off first, otherwise the in-tab draft.
 useEffect(()=>{
  const handoff=takePlayerHandoff();
  if(handoff){
   const s=handoff.record.player!;
   setD({...formsFrom(s),stage:handoff.resume?'report':'goal',surveyIndex:0});
   if(handoff.resume)setDoc(handoff.record);
   else setPrevious({snapshot:s,createdAt:handoff.record.createdAt});
  }else{
   try{const raw=sessionStorage.getItem(DRAFT_KEY);if(raw){const saved=JSON.parse(raw) as Draft;if(saved&&typeof saved==='object'){const stage=saved.stage==='report'?'ads':STAGES.includes(saved.stage)?saved.stage:'intro';setD({stage,surveyIndex:Number.isInteger(saved.surveyIndex)?Math.max(0,Math.min(saved.surveyIndex,activeSurveyItems().length-1)):0,answers:cleanAnswers(saved.answers),goal:mergeStrings(emptyGoal,saved.goal),business:mergeStrings(emptyBusiness,saved.business),ad:mergeStrings(emptyAd,saved.ad),market:saved.market&&typeof saved.market==='object'?saved.market:null});}}}catch{/* storage unavailable */}
  }
  setRestored(true);
 },[]);
 // Keep the draft in this tab only (sessionStorage), so a refresh or login round trip keeps progress.
 useEffect(()=>{if(restored)try{sessionStorage.setItem(DRAFT_KEY,JSON.stringify(d));}catch{/* ignore */}},[d,restored]);

 const goal=useMemo(()=>growthTarget(goalInput(d.goal)),[d.goal]);
 const profit=useMemo(()=>profitability(businessInput(d.business)),[d.business]);
 const playerDraft=useMemo(()=>({answers:d.answers,goal:goalInput(d.goal),business:businessInput(d.business),ad:adInput(d.ad),market:d.market}),[d.answers,d.goal,d.business,d.ad,d.market]);
 const results=useMemo(()=>goal&&profit?analyse(playerDraft):null,[goal,profit,playerDraft]);

 const go=useCallback((stage:Stage)=>{
  setD(x=>({...x,stage}));
  requestAnimationFrame(()=>{window.scrollTo({top:0,behavior:'instant'});root.current?.querySelector<HTMLElement>('h1[tabindex="-1"],h2[tabindex="-1"]')?.focus({preventScroll:true});});
 },[]);
 const patch=(p:Partial<Draft>)=>setD(x=>({...x,...p}));

 function toReport(){
  const s=snapshot(playerDraft);
  if(!s)return;
  if(!doc||JSON.stringify(doc.player?.results)!==JSON.stringify(s.results))setDoc({...playerDocument(s),version:1,id:crypto.randomUUID(),createdAt:new Date().toISOString()});
  go('report');
 }
 function nextFromGoal(){if(Object.keys(goalErrors(goalInput(d.goal))).length){setErrors(e=>({...e,goal:true}));focusFirstError();return;}go('business');}
 function nextFromBusiness(){
  if(Object.keys(businessErrors(businessInput(d.business))).length){setErrors(e=>({...e,business:true}));focusFirstError();return;}
  // Ad spend entered in the business step carries over to the ad step unless the user changed it there.
  setD(x=>({...x,ad:x.ad.spend===''||x.ad.spend===x.business.adSpend?{...x.ad,spend:x.business.adSpend}:x.ad,stage:'profit'}));
  requestAnimationFrame(()=>{window.scrollTo({top:0,behavior:'instant'});root.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus({preventScroll:true});});
 }
 function focusFirstError(){requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());}

 const BACK:Partial<Record<Stage,Stage>>={'survey-intro':'intro',survey:'survey-intro','survey-done':'survey',goal:'survey-done',business:'goal',profit:'business',growth:'profit',market:'growth',ads:'market',report:'ads'};
 useDiagnosisBack(d.stage!=='intro',()=>{const back=BACK[d.stage];if(back)go(back);},true);

 const step=STEP_OF[d.stage];
 const items=activeSurveyItems();
 // Guard: never show an analysis whose inputs are missing (e.g. after a partial restore).
 const stage:Stage=(['profit','growth','market','ads','report'] as Stage[]).includes(d.stage)&&!results?(goal?'business':'goal'):d.stage;

 return <div ref={root} className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis pl-root" data-player-flow="" data-stage={stage}>
  <DiagnosisHeader mode="player" onChoose={()=>router.push('/tools/')}/>
  {stage==='intro'?<PlayerIntro film={film} onStart={()=>go('survey-intro')}/>:
  <main className="mp-main pl-main">
   <PlayerSteps current={step}/>
   {stage==='survey-intro'&&<SurveyIntro onStart={()=>go('survey')} onBack={()=>go('intro')}/>}
   {stage==='survey'&&<SurveyFlow answers={d.answers} index={d.surveyIndex} onIndex={i=>patch({surveyIndex:i})} onAnswer={(id,a)=>patch({answers:{...d.answers,[id]:a}})} onDone={()=>go('survey-done')} onExit={()=>go('survey-intro')}/>}
   {stage==='survey-done'&&<SurveyDone onNext={()=>go('goal')} onBack={()=>{patch({surveyIndex:items.length-1});go('survey');}}/>}
   {stage==='goal'&&<PlayerGoal form={d.goal} onChange={goal=>patch({goal})} onNext={nextFromGoal} onBack={()=>go('survey-done')} showErrors={errors.goal}/>}
   {stage==='business'&&<PlayerBusiness form={d.business} onChange={business=>patch({business})} goal={goal} onNext={nextFromBusiness} onBack={()=>go('goal')} showErrors={errors.business}/>}
   {stage==='profit'&&results&&<PlayerProfit p={results.profit} onNext={()=>go('growth')} onBack={()=>go('business')}/>}
   {stage==='growth'&&results&&<PlayerGrowth g={results.goal} gap={results.gap} p={results.profit} onNext={()=>go('market')} onBack={()=>go('profit')}/>}
   {stage==='market'&&results&&<PlayerMarket initialTerm={d.goal.category||d.goal.business} saved={d.market} p={results.profit} onSave={market=>patch({market})} onNext={()=>go('ads')} onBack={()=>go('growth')}/>}
   {stage==='ads'&&results&&<PlayerAds form={d.ad} onChange={ad=>patch({ad})} businessRate={results.profit.contributionRate} businessSpend={businessInput(d.business).adSpend} onNext={toReport} onBack={()=>go('market')}/>}
   {stage==='report'&&doc?.player&&<PlayerReport s={doc.player} createdAt={doc.createdAt} previous={previous??undefined}
     actions={<div className="pl-doc-actions"><DiagnosisDownload key={doc.id} report={doc} snapshot={doc}/><div className="pl-doc-nav"><button type="button" className="mp-secondary" data-diagnosis-back onClick={()=>go('ads')}>광고 효율로 돌아가기</button><button type="button" className="mp-secondary" onClick={()=>go('goal')}>진단 조건 수정하기</button></div></div>}/>}
  </main>}
 </div>;
}
