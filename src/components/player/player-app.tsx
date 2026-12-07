'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {DiagnosisHeader} from '../diagnosis-header';
import {DiagnosisDownload} from '../diagnosis-download';
import {useDiagnosisBack} from '../use-diagnosis-back';
import {growthTarget,profitability,goalErrors,businessErrors} from '@/lib/player/analysis';
import {activeSurveyItems,cleanAnswers,operatingStyle,type SurveyAnswers,type SurveyPeriod} from '@/lib/player/survey';
import {analyse,snapshot,playerDocument,takePlayerHandoff,storedStyle,type PlayerSnapshot} from '@/lib/player/document';
import {cleanObservations,emptyObservations,type MarketEvidence,type Observations} from '@/lib/player/insights';
import {emptyScale,type BusinessScale} from '@/lib/player/strategies';
import {cleanPlan,planSuggestions,type ActionPlan} from '@/lib/player/plan';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {isDraftPreviewMode} from '@/lib/draft-preview-stage';
import {loadProgress,saveProgress,clearProgress,type SavedProgress} from '@/lib/diagnosis-progress';
import {ResumeChoice,ProgressSaveBar} from '../diagnosis-progress';
import {PlayerIntro} from './player-intro';
import {SurveyIntro,SurveyFlow} from './player-survey';
import {StyleResult} from './player-style';
import {PlayerPlan,StageStrategies} from './player-plan';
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

type Stage='intro'|'survey-intro'|'survey'|'style'|'goal'|'business'|'profit'|'growth'|'market'|'ads'|'plan'|'report';
const STEP_OF:Record<Stage,number>={intro:0,'survey-intro':1,survey:1,style:1,goal:2,business:3,profit:4,growth:4,market:4,ads:4,plan:5,report:5};
/** v2: survey answers changed shape, so a v1 draft is not restored. */
const DRAFT_KEY='kitsnode-player-draft-v2';
type Draft={stage:Stage;surveyIndex:number;answers:SurveyAnswers;surveyPeriod:SurveyPeriod;goal:GoalForm;scale:BusinessScale;business:BusinessForm;observations:Observations;ad:AdForm;market:MarketEvidence|null;plan:ActionPlan|null;rediagnosis?:boolean};
const initial:Draft={stage:'intro',surveyIndex:0,answers:{},surveyPeriod:'recent-3m',goal:emptyGoal,scale:emptyScale,business:emptyBusiness,observations:emptyObservations,ad:emptyAd,market:null,plan:null};

const STAGES=Object.keys(STEP_OF) as Stage[];
/** Restore only known fields with the default's type, so an old or partial draft can never break a step. */
function mergeStrings<T extends Record<string,string>>(base:T,raw:unknown):T{
 const out={...base};
 if(raw&&typeof raw==='object')for(const key of Object.keys(base) as (keyof T)[]){const v=(raw as Record<string,unknown>)[key as string];if(typeof v==='string')out[key]=v as T[keyof T];}
 return out;
}
const str=(v:number|null|undefined)=>v===null||v===undefined?'':String(v);
const cleanScale=(raw:unknown):BusinessScale=>mergeStrings(emptyScale as unknown as Record<string,string>,raw) as unknown as BusinessScale;
/**
 * Turn a saved snapshot back into editable forms. Login return keeps everything; a rediagnosis
 * starts a new survey (answers are never carried over or converted) and a new plan.
 */
function formsFrom(s:PlayerSnapshot,resume:boolean):Omit<Draft,'stage'|'surveyIndex'>{
 const b=s.business;
 return {
  answers:resume?cleanAnswers(s.answers):{},
  surveyPeriod:s.surveyPeriod==='since-start'?'since-start':'recent-3m',
  scale:cleanScale(s.scale),
  observations:resume?cleanObservations(s.observations):emptyObservations,
  plan:resume?cleanPlan(s.plan):null,
  rediagnosis:!resume,
  goal:{business:s.goal.business,category:s.goal.category,currentAnnual:str(s.goal.currentAnnual),basis:s.goal.basis,targetAnnual:str(s.goal.targetAnnual),months:str(s.goal.months)},
  business:{periodMonths:String(b.periodMonths),scope:b.scope,monthlySales:str(b.monthlySales),monthlyUnits:str(b.monthlyUnits),avgPrice:str(b.avgPrice),productCost:str(b.productCost),variableMode:b.variableMode,variableTotal:str(b.variableTotal),platformFee:str(b.variable.platformFee),paymentFee:str(b.variable.paymentFee),shipping:str(b.variable.shipping),packaging:str(b.variable.packaging),returns:str(b.variable.returns),adSpend:str(b.adSpend),fixedMode:b.fixedMode,fixedTotal:str(b.fixedTotal),labor:str(b.fixed.labor),rent:str(b.fixed.rent),outsourcing:str(b.fixed.outsourcing),other:str(b.fixed.other),inventory:str(b.inventory),cash:str(b.cash)},
  ad:{status:s.ad.status,spend:str(s.ad.spend),revenue:str(s.ad.revenue),orders:str(s.ad.orders),clicks:str(s.ad.clicks),cpc:str(s.ad.cpc),cvr:str(s.ad.cvr),aov:str(s.ad.aov),productRate:str(s.ad.productRate)},
  market:s.market,
 };
}

/** Rebuild a draft from saved JSON, keeping only known fields. A saved report reopens at the plan step. */
function restoreDraft(saved:Draft):Draft{
 const stage=saved.stage==='report'?'plan':STAGES.includes(saved.stage)?saved.stage:'intro';
 return {stage,surveyIndex:Number.isInteger(saved.surveyIndex)?Math.max(0,Math.min(saved.surveyIndex,activeSurveyItems().length-1)):0,answers:cleanAnswers(saved.answers),surveyPeriod:saved.surveyPeriod==='since-start'?'since-start':'recent-3m',goal:mergeStrings(emptyGoal,saved.goal),scale:cleanScale(saved.scale),business:mergeStrings(emptyBusiness,saved.business),observations:cleanObservations(saved.observations),ad:mergeStrings(emptyAd,saved.ad),market:saved.market&&typeof saved.market==='object'?saved.market:null,plan:cleanPlan(saved.plan),rediagnosis:saved.rediagnosis===true};
}
const STAGE_LABEL:Record<Stage,string>={intro:'인트로','survey-intro':'운영 스타일 설문 안내',survey:'운영 스타일 설문',style:'운영 스타일 결과',goal:'성장 목표',business:'사업 현황',profit:'수익성 분석',growth:'성장 격차 분석',market:'검색 수요',ads:'광고 효율',plan:'90일 실행 계획',report:'종합 진단서'};
const stageLabel=(d:Draft)=>d.stage==='survey'?`운영 스타일 설문 ${d.surveyIndex+1} / ${activeSurveyItems().length}`:STAGE_LABEL[d.stage];
const hasProgress=(d:Draft)=>d.stage!=='intro'||Object.keys(d.answers).length>0||d.goal.business!=='';

export function PlayerApp({film}:{film:boolean}){
 const router=useRouter();
 const [d,setD]=useState<Draft>(initial);
 const [restored,setRestored]=useState(false);
 /** Saved progress waiting for the visitor's choice; nothing is autosaved until they choose. */
 const [pending,setPending]=useState<SavedProgress<Draft>|null>(null);
 const [savedAt,setSavedAt]=useState<string|null>(null);
 const [saveFailed,setSaveFailed]=useState(false);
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
   setD({...formsFrom(s,handoff.resume),stage:handoff.resume?'report':'survey-intro',surveyIndex:0});
   if(handoff.resume)setDoc(handoff.record);
   else setPrevious({snapshot:s,createdAt:handoff.record.createdAt});
  }else{
   // An unfinished diagnosis saved in this browser: ask whether to continue or start over.
   let saved=isDraftPreviewMode()?null:loadProgress<Draft>('player');
   try{const raw=sessionStorage.getItem(DRAFT_KEY);if(raw){sessionStorage.removeItem(DRAFT_KEY);if(!saved){const legacy=JSON.parse(raw) as Draft;if(legacy&&typeof legacy==='object'){const draft=restoreDraft(legacy);if(hasProgress(draft))saved={version:1,tool:'player',savedAt:new Date().toISOString(),step:stageLabel(draft),name:draft.goal.business,data:legacy};}}}}catch{/* storage unavailable */}
   if(saved){try{const draft=restoreDraft(saved.data);if(hasProgress(draft))setPending({...saved,data:draft});else clearProgress('player');}catch{clearProgress('player');}}
  }
  setRestored(true);
 },[]);
 // Autosave to this browser shortly after each change, so the visitor can leave and continue later.
 const saveNow=useCallback((draft:Draft)=>{if(!hasProgress(draft))return;const at=saveProgress('player',draft,{step:stageLabel(draft),name:draft.goal.business.trim()});if(at){setSavedAt(at);setSaveFailed(false);}else setSaveFailed(true);},[]);
 useEffect(()=>{if(!restored||pending||isDraftPreviewMode())return;const t=setTimeout(()=>saveNow(d),400);return ()=>clearTimeout(t);},[d,restored,pending,saveNow]);

 const goal=useMemo(()=>growthTarget(goalInput(d.goal)),[d.goal]);
 const profit=useMemo(()=>profitability(businessInput(d.business)),[d.business]);
 const playerDraft=useMemo(()=>({answers:d.answers,surveyPeriod:d.surveyPeriod,goal:goalInput(d.goal),scale:d.scale,business:businessInput(d.business),observations:d.observations,ad:adInput(d.ad),market:d.market,plan:d.plan}),[d.answers,d.surveyPeriod,d.goal,d.scale,d.business,d.observations,d.ad,d.market,d.plan]);
 const results=useMemo(()=>goal&&profit?analyse(playerDraft):null,[goal,profit,playerDraft]);
 const style=useMemo(()=>storedStyle(operatingStyle(d.answers)),[d.answers]);
 const suggestions=useMemo(()=>results?planSuggestions(results,results.strategies??[]):[],[results]);

 const go=useCallback((stage:Stage)=>{
  setD(x=>({...x,stage}));
  requestAnimationFrame(()=>{window.scrollTo({top:0,behavior:'instant'});root.current?.querySelector<HTMLElement>('h1[tabindex="-1"],h2[tabindex="-1"]')?.focus({preventScroll:true});});
 },[]);
 const patch=(p:Partial<Draft>)=>setD(x=>({...x,...p}));

 function toReport(withPlan=true){
  const s=snapshot(withPlan?playerDraft:{...playerDraft,plan:null});
  if(!s)return;
  if(!withPlan)patch({plan:null});
  // A changed result or plan is a new document (new id), so a saved record is never altered.
  if(!doc||JSON.stringify(doc.player?.results)!==JSON.stringify(s.results)||JSON.stringify(doc.player?.plan??null)!==JSON.stringify(s.plan??null)||JSON.stringify(doc.player?.scale??null)!==JSON.stringify(s.scale??null))setDoc({...playerDocument(s),version:1,id:crypto.randomUUID(),createdAt:new Date().toISOString()});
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

 const BACK:Partial<Record<Stage,Stage>>={'survey-intro':'intro',survey:'survey-intro',style:'survey',goal:'style',business:'goal',profit:'business',growth:'profit',market:'growth',ads:'market',plan:'ads',report:'plan'};
 useDiagnosisBack(d.stage!=='intro',()=>{const back=BACK[d.stage];if(back)go(back);},true);

 const step=STEP_OF[d.stage];
 const items=activeSurveyItems();
 // Guard: never show an analysis whose inputs are missing (e.g. after a partial restore).
 const stage:Stage=(['profit','growth','market','ads','plan','report'] as Stage[]).includes(d.stage)&&!results?(goal?'business':'goal'):d.stage;

 return <div ref={root} className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis pl-root" data-player-flow="" data-stage={stage}>
  <DiagnosisHeader mode="player" onChoose={()=>router.push('/tools/')}/>
  {pending?<main className="mp-main pl-main"><ResumeChoice className="pl-resume" title="PLAYER" nameLabel="사업명" step={pending.step} name={pending.name} savedAt={pending.savedAt}
    onResume={()=>{const draft=pending.data;setPending(null);setSavedAt(pending.savedAt);go(draft.stage);setD(draft);}}
    onRestart={()=>{clearProgress('player');setPending(null);setSavedAt(null);setD(initial);setDoc(null);setPrevious(null);window.scrollTo({top:0,behavior:'instant'});}}/></main>:
  stage==='intro'?<PlayerIntro film={film} onStart={()=>go('survey-intro')}/>:
  <main className="mp-main pl-main">
   <PlayerSteps current={step}/>
   {stage!=='report'&&<ProgressSaveBar className="pl-savebar" savedAt={savedAt} failed={saveFailed} onSave={()=>saveNow(d)}/>}
   {stage==='survey-intro'&&<SurveyIntro period={d.surveyPeriod} onPeriod={surveyPeriod=>patch({surveyPeriod})} rediagnosis={d.rediagnosis} onStart={()=>go('survey')} onBack={()=>go('intro')}/>}
   {stage==='survey'&&<SurveyFlow answers={d.answers} index={d.surveyIndex} onIndex={i=>patch({surveyIndex:i})} onAnswer={(id,a)=>setD(x=>({...x,answers:{...x.answers,[id]:a}}))} onDone={()=>go('style')} onExit={()=>go('survey-intro')}/>}
   {stage==='style'&&<StyleResult style={style} onNext={()=>go('goal')} onBack={()=>{patch({surveyIndex:items.length-1});go('survey');}}/>}
   {stage==='goal'&&<PlayerGoal form={d.goal} onChange={goal=>patch({goal})} scale={d.scale} onScale={scale=>patch({scale})} onNext={nextFromGoal} onBack={()=>go('style')} showErrors={errors.goal}/>}
   {stage==='business'&&<PlayerBusiness form={d.business} onChange={business=>patch({business})} observations={d.observations} onObservations={observations=>patch({observations})} goal={goal} onNext={nextFromBusiness} onBack={()=>go('goal')} showErrors={errors.business}/>}
   {stage==='profit'&&results&&<PlayerProfit p={results.profit} onNext={()=>go('growth')} onBack={()=>go('business')}/>}
   {stage==='growth'&&results&&<PlayerGrowth g={results.goal} gap={results.gap} p={results.profit} extra={<StageStrategies scale={d.scale} strategies={results.strategies??[]}/>} onNext={()=>go('market')} onBack={()=>go('profit')}/>}
   {stage==='market'&&results&&<PlayerMarket initialTerm={d.goal.category||d.goal.business} saved={d.market} p={results.profit} onSave={market=>patch({market})} onNext={()=>go('ads')} onBack={()=>go('growth')}/>}
   {stage==='ads'&&results&&<PlayerAds form={d.ad} onChange={ad=>patch({ad})} businessRate={results.profit.contributionRate} businessSpend={businessInput(d.business).adSpend} onNext={()=>go('plan')} onBack={()=>go('market')}/>}
   {stage==='plan'&&results&&<PlayerPlan plan={d.plan} suggestions={suggestions} onChange={plan=>patch({plan})} onNext={()=>toReport()} onSkip={()=>toReport(false)} onBack={()=>go('ads')}/>}
   {stage==='report'&&doc?.player&&<PlayerReport s={doc.player} createdAt={doc.createdAt} previous={previous??undefined}
     actions={<div className="pl-doc-actions"><DiagnosisDownload key={doc.id} report={doc} snapshot={doc}/><div className="pl-doc-nav"><button type="button" className="mp-secondary" data-diagnosis-back onClick={()=>go('plan')}>{doc.player.plan?'실행 계획 수정하기':'90일 실행 계획 작성하기'}</button><button type="button" className="mp-secondary" onClick={()=>go('goal')}>진단 조건 수정하기</button></div></div>}/>}
  </main>}
 </div>;
}
