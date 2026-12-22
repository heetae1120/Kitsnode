'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {DiagnosisHeader} from '../diagnosis-header';
import {SignalWaveBackground} from '../signal-wave-background';
import {DiagnosisDownload} from '../diagnosis-download';
import {useDiagnosisBack} from '../use-diagnosis-back';
import {growthTarget,profitability,goalErrors,businessErrors} from '@/lib/player/analysis';
import {activeSurveyItems,cleanAnswers,surveyComplete,type SurveyAnswers,type SurveyPeriod} from '@/lib/player/survey';
import {takeSurveyHandoff} from '@/lib/quick-survey-handoff';
import {analyse,snapshot,playerDocument,takePlayerHandoff,type PlayerSnapshot} from '@/lib/player/document';
import {DISCOVERY_PARTS,DISCOVERY_VERSION,cleanDiscovery,discoveryComplete,hasDiscoveryInput,isVisible,missingAnswers,partQuestions,type DiscoveryAnswers} from '@/lib/player/discovery';
import {cleanObservations,emptyObservations,type MarketEvidence,type Observations} from '@/lib/player/insights';
import {emptyScale,type BusinessScale} from '@/lib/player/strategies';
import {cleanPlan,planSuggestions,type ActionPlan} from '@/lib/player/plan';
import type {DiagnosisDocument} from '@/lib/diagnosis-document';
import {isDraftPreviewMode} from '@/lib/draft-preview-stage';
import {loadProgress,saveProgress,clearProgress,type SavedProgress} from '@/lib/diagnosis-progress';
import {ResumeChoice,ProgressSaveBar} from '../diagnosis-progress';
import {PlayerIntro} from './player-intro';
import {DiscoveryIntro,DiscoveryPartForm,DiscoverySummary} from './player-discovery';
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

/**
 * Step 1 is 사업 이해 (BUSINESS DISCOVERY): intro → five parts → summary. The operating-style test
 * that used to be step 1 is the separate BUSINESS STYLE service (/tools/style/).
 */
type Stage='intro'|'discovery-intro'|'discovery'|'discovery-summary'|'goal'|'business'|'profit'|'growth'|'market'|'ads'|'plan'|'report';
const STEP_OF:Record<Stage,number>={intro:0,'discovery-intro':1,discovery:1,'discovery-summary':1,goal:2,business:3,profit:4,growth:4,market:4,ads:4,plan:5,report:5};
/** Stages of drafts saved before step 1 changed; they reopen at the 사업 이해 intro. */
const OLD_STEP1=new Set(['survey-intro','survey','style']);
/** v2: survey answers changed shape, so a v1 draft is not restored. */
const DRAFT_KEY='kitsnode-player-draft-v2';
/**
 * `answers` (operating style) stays only so that a draft or record saved before the change keeps
 * its answers; new diagnoses leave it empty. `discovery` holds the step 1 answers.
 */
type Draft={stage:Stage;discoveryPart:number;discovery:DiscoveryAnswers;answers:SurveyAnswers;surveyPeriod:SurveyPeriod;goal:GoalForm;scale:BusinessScale;business:BusinessForm;observations:Observations;ad:AdForm;market:MarketEvidence|null;plan:ActionPlan|null;rediagnosis?:boolean};
const initial:Draft={stage:'intro',discoveryPart:0,discovery:{},answers:{},surveyPeriod:'recent-3m',goal:emptyGoal,scale:emptyScale,business:emptyBusiness,observations:emptyObservations,ad:emptyAd,market:null,plan:null};

const STAGES=Object.keys(STEP_OF) as Stage[];
function signalFraction(stage:Stage,d:Draft){
 if(stage==='discovery'){
  const part=DISCOVERY_PARTS[d.discoveryPart].key;
  const count=partQuestions(part).filter(q=>isVisible(q,d.discovery)).length;
  const answered=count?1-missingAnswers(part,d.discovery).length/count:1;
  return (d.discoveryPart+answered)/DISCOVERY_PARTS.length;
 }
 if(stage==='discovery-summary')return 1;
 if(stage==='goal')return 1-Object.keys(goalErrors(goalInput(d.goal))).length/4;
 if(stage==='business'){
  const errors=businessErrors(businessInput(d.business));
  const fields=(['monthlySales','productCost','monthlyUnits','avgPrice'] as const)
   .filter(key=>key==='monthlySales'||key==='productCost'||d.business[key]!=='');
  return fields.filter(key=>!errors[key]).length/fields.length;
 }
 if(STEP_OF[stage]===4)return ['profit','growth','market','ads'].indexOf(stage)/4;
 if(stage==='plan')return d.plan?.problem.trim()?1:0;
 return 0;
}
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
 * starts new operating-style answers (never carried over or converted) and a new plan, and keeps
 * the 사업 이해 answers to edit.
 */
function formsFrom(s:PlayerSnapshot,resume:boolean):Omit<Draft,'stage'|'discoveryPart'>{
 const b=s.business;
 return {
  // 사업 이해 answers describe the business, like the business inputs below, so a rediagnosis keeps them to edit.
  discovery:cleanDiscovery(s.discovery?.answers),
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
 const stage:Stage=saved.stage==='report'?'plan':STAGES.includes(saved.stage)?saved.stage:OLD_STEP1.has(saved.stage)?'discovery-intro':'intro';
 return {stage,discoveryPart:Number.isInteger(saved.discoveryPart)?Math.max(0,Math.min(saved.discoveryPart,DISCOVERY_PARTS.length-1)):0,discovery:cleanDiscovery(saved.discovery),answers:cleanAnswers(saved.answers),surveyPeriod:saved.surveyPeriod==='since-start'?'since-start':'recent-3m',goal:mergeStrings(emptyGoal,saved.goal),scale:cleanScale(saved.scale),business:mergeStrings(emptyBusiness,saved.business),observations:cleanObservations(saved.observations),ad:mergeStrings(emptyAd,saved.ad),market:saved.market&&typeof saved.market==='object'?saved.market:null,plan:cleanPlan(saved.plan),rediagnosis:saved.rediagnosis===true};
}
const STAGE_LABEL:Record<Stage,string>={intro:'인트로','discovery-intro':'사업 이해 안내',discovery:'사업 이해',"discovery-summary":'사업 이해 요약',goal:'성장 목표',business:'사업 현황',profit:'수익성 분석',growth:'성장 격차 분석',market:'검색 수요',ads:'광고 효율',plan:'90일 실행 계획',report:'종합 진단서'};
const stageLabel=(d:Draft)=>d.stage==='discovery'?`사업 이해 PART 0${d.discoveryPart+1} / 0${DISCOVERY_PARTS.length} · ${DISCOVERY_PARTS[d.discoveryPart].label}`:STAGE_LABEL[d.stage];
const hasProgress=(d:Draft)=>d.stage!=='intro'||Object.keys(d.answers).length>0||hasDiscoveryInput(d.discovery)||d.goal.business!=='';
/**
 * A draft saved while the old step 1 (the operating-style test) was unfinished: its answers belong to
 * BUSINESS STYLE now. They move to that service's own draft (never over one that exists) instead of
 * being deleted, and the PLAYER draft continues with 사업 이해.
 */
function moveStyleAnswers(raw:Draft,draft:Draft):Draft{
 const answers=draft.answers;
 if(!OLD_STEP1.has(raw.stage)||Object.keys(answers).length===0)return draft;
 const existing=loadProgress<{answers?:unknown}>('style');
 // Already moved (the same answers wait there): continue without them. Another style draft is never replaced.
 if(existing)return JSON.stringify(cleanAnswers(existing.data.answers))===JSON.stringify(answers)?{...draft,answers:{}}:draft;
 const index=Math.max(0,Math.min(Number.isInteger((raw as {surveyIndex?:number}).surveyIndex)?(raw as {surveyIndex?:number}).surveyIndex!:0,activeSurveyItems().length-1));
 const done=surveyComplete(answers);
 const moved=saveProgress('style',{stage:done?'result':'survey',index,answers,period:draft.surveyPeriod},{step:done?'결과':`설문 ${index+1} / ${activeSurveyItems().length}`,name:`${Object.keys(answers).length} / ${activeSurveyItems().length}문항 응답`});
 return moved?{...draft,answers:{}}:draft;
}
/** Name shown on the resume screen: the business name, or the product from step 1 until it is entered. */
const draftName=(d:Draft)=>d.goal.business.trim()||(d.discovery.product?.text??'').trim();
/** Needs step 1 first: a new diagnosis without 사업 이해 (an old draft that has style answers may go on). */
const needsDiscovery=(d:Draft)=>!discoveryComplete(d.discovery)&&Object.keys(d.answers).length===0;

export function PlayerApp({film}:{film:boolean}){
 const router=useRouter();
 const [d,setD]=useState<Draft>(initial);
 const surveyDraft=useRef<Draft|null>(null);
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
  const survey=takeSurveyHandoff('player');
  if(handoff){
   const s=handoff.record.player!;
   setD({...formsFrom(s,handoff.resume),stage:handoff.resume?'report':'discovery-intro',discoveryPart:0});
   if(handoff.resume)setDoc(handoff.record);
   else setPrevious({snapshot:s,createdAt:handoff.record.createdAt});
  }else{
   if(survey){
    surveyDraft.current={...initial,discovery:{product:{text:survey.item}}};
    setD(surveyDraft.current);
   }
   // An unfinished diagnosis saved in this browser: ask whether to continue or start over.
   let saved=isDraftPreviewMode()?null:loadProgress<Draft>('player');
   try{const raw=sessionStorage.getItem(DRAFT_KEY);if(raw){sessionStorage.removeItem(DRAFT_KEY);if(!saved){const legacy=JSON.parse(raw) as Draft;if(legacy&&typeof legacy==='object'){const draft=restoreDraft(legacy);if(hasProgress(draft))saved={version:1,tool:'player',savedAt:new Date().toISOString(),step:stageLabel(draft),name:draftName(draft),data:legacy};}}}}catch{/* storage unavailable */}
   if(saved){try{const draft=moveStyleAnswers(saved.data,restoreDraft(saved.data));if(hasProgress(draft))setPending({...saved,data:draft});else clearProgress('player');}catch{clearProgress('player');}}
  }
  setRestored(true);
 },[]);
 // Autosave to this browser shortly after each change, so the visitor can leave and continue later.
 const saveNow=useCallback((draft:Draft)=>{if(!hasProgress(draft))return;const at=saveProgress('player',draft,{step:stageLabel(draft),name:draftName(draft)});if(at){setSavedAt(at);setSaveFailed(false);}else setSaveFailed(true);},[]);
 useEffect(()=>{if(!restored||pending||d===surveyDraft.current||isDraftPreviewMode())return;const t=setTimeout(()=>saveNow(d),400);return ()=>clearTimeout(t);},[d,restored,pending,saveNow]);

 const goal=useMemo(()=>growthTarget(goalInput(d.goal)),[d.goal]);
 const profit=useMemo(()=>profitability(businessInput(d.business)),[d.business]);
 const playerDraft=useMemo(()=>({answers:d.answers,surveyPeriod:d.surveyPeriod,goal:goalInput(d.goal),scale:d.scale,business:businessInput(d.business),observations:d.observations,ad:adInput(d.ad),market:d.market,plan:d.plan,...(discoveryComplete(d.discovery)?{discovery:{version:DISCOVERY_VERSION,answers:d.discovery}}:{})}),[d.answers,d.surveyPeriod,d.goal,d.scale,d.business,d.observations,d.ad,d.market,d.plan,d.discovery]);
 const results=useMemo(()=>goal&&profit?analyse(playerDraft):null,[goal,profit,playerDraft]);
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
  if(!doc||JSON.stringify(doc.player?.results)!==JSON.stringify(s.results)||JSON.stringify(doc.player?.plan??null)!==JSON.stringify(s.plan??null)||JSON.stringify(doc.player?.scale??null)!==JSON.stringify(s.scale??null)||JSON.stringify(doc.player?.discovery??null)!==JSON.stringify(s.discovery??null))setDoc({...playerDocument(s),version:1,id:crypto.randomUUID(),createdAt:new Date().toISOString()});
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

 const BACK:Partial<Record<Stage,Stage>>={'discovery-intro':'intro',discovery:'discovery-intro','discovery-summary':'discovery',goal:'discovery-summary',business:'goal',profit:'business',growth:'profit',market:'growth',ads:'market',plan:'ads',report:'plan'};
 useDiagnosisBack(d.stage!=='intro',()=>{if(d.stage==='discovery'&&d.discoveryPart>0){patch({discoveryPart:d.discoveryPart-1});go('discovery');return;}const back=BACK[d.stage];if(back)go(back);},true);

 const step=STEP_OF[d.stage];
 // Guards: never show an analysis whose inputs are missing (e.g. after a partial restore), and
 // never start step 2 of a new diagnosis without step 1. A saved report (doc) is always shown.
 const later=(['goal','business','profit','growth','market','ads','plan','report'] as Stage[]).includes(d.stage);
 const stage:Stage=d.stage==='discovery-summary'&&!discoveryComplete(d.discovery)?'discovery':later&&needsDiscovery(d)&&!(d.stage==='report'&&doc)?'discovery-intro':(['profit','growth','market','ads','plan','report'] as Stage[]).includes(d.stage)&&!results?(goal?'business':'goal'):d.stage;

 return <div ref={root} className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis pl-root" data-player-flow="" data-stage={stage}>
  {!pending&&stage!=='intro'&&stage!=='report'&&<SignalWaveBackground step={STEP_OF[stage]} steps={5}
    fraction={signalFraction(stage,d)} quiet={STEP_OF[stage]>=4}/>}
  <DiagnosisHeader mode="player" onChoose={()=>router.push('/tools/')}/>
  {pending?<main className="mp-main pl-main"><ResumeChoice className="pl-resume" title="PLAYER" nameLabel={pending.data.goal.business.trim()?'사업명':'상품·서비스'} step={pending.step} name={pending.name} savedAt={pending.savedAt}
    onResume={()=>{const draft=pending.data;setPending(null);setSavedAt(pending.savedAt);go(draft.stage);setD(draft);}}
    onRestart={()=>{clearProgress('player');setPending(null);setSavedAt(null);setD(surveyDraft.current??initial);setDoc(null);setPrevious(null);window.scrollTo({top:0,behavior:'instant'});}}/></main>:
  stage==='intro'?<PlayerIntro film={film} onStart={()=>go('discovery-intro')}/>:
  <main className="mp-main pl-main">
   <PlayerSteps current={step}/>
   {stage!=='report'&&<ProgressSaveBar className="pl-savebar" savedAt={savedAt} failed={saveFailed} onSave={()=>saveNow(d)}/>}
   {stage==='discovery-intro'&&<DiscoveryIntro rediagnosis={d.rediagnosis&&hasDiscoveryInput(d.discovery)} onStart={()=>{patch({discoveryPart:0});go('discovery');}} onBack={()=>go('intro')}/>}
   {stage==='discovery'&&<DiscoveryPartForm key={d.discoveryPart} index={d.discoveryPart} answers={d.discovery} onChange={discovery=>patch({discovery})}
     onNext={()=>{if(d.discoveryPart<DISCOVERY_PARTS.length-1){patch({discoveryPart:d.discoveryPart+1});go('discovery');}else go('discovery-summary');}}
     onBack={()=>{if(d.discoveryPart>0){patch({discoveryPart:d.discoveryPart-1});go('discovery');}else go('discovery-intro');}}/>}
   {stage==='discovery-summary'&&<DiscoverySummary answers={d.discovery} onNext={()=>go('goal')} onBack={()=>{patch({discoveryPart:DISCOVERY_PARTS.length-1});go('discovery');}} onEdit={()=>{patch({discoveryPart:0});go('discovery');}}/>}
   {stage==='goal'&&<PlayerGoal form={d.goal} onChange={goal=>patch({goal})} scale={d.scale} onScale={scale=>patch({scale})} onNext={nextFromGoal} onBack={()=>go(discoveryComplete(d.discovery)?'discovery-summary':'discovery-intro')} showErrors={errors.goal}/>}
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
