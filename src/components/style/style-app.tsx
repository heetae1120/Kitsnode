'use client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {ArrowLeft,ArrowUpRight,RotateCcw} from 'lucide-react';
import {DiagnosisHeader} from '../diagnosis-header';
import {useDiagnosisBack} from '../use-diagnosis-back';
import {useSavedDiagnoses} from '../diagnosis-download';
import {ResumeChoice,ProgressSaveBar} from '../diagnosis-progress';
import {SurveyIntro,SurveyFlow} from '../player/player-survey';
import {StyleBars} from '../player/player-style';
import {StyleLibrary} from './style-library';
import {PART_ORDER,SURVEY_PARTS,SURVEY_PERIODS,activeSurveyItems,cleanAnswers,operatingStyle,surveyComplete,type SurveyAnswers,type SurveyPeriod} from '@/lib/player/survey';
import {storedStyle} from '@/lib/player/document';
import {styleRecord,addStyleRecord,updateStyleRecords,styleHandoff,takeStyleHandoff,leanName,MAX_STYLE_RECORDS,type StyleRecord} from '@/lib/business-style';
import {loadProgress,saveProgress,clearProgress,type SavedProgress} from '@/lib/diagnosis-progress';
import {isDraftPreviewMode} from '@/lib/draft-preview-stage';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {saveMemberReturn} from '@/lib/member-return';
import '@/app/tools/marketing-planner.css';
import '@/app/tools/diagnosis-studio.css';
import '@/app/tools/selling-diagnosis.css';
import '../starter-report.css';
import '../player/player.css';
import './style.css';

type Stage='intro'|'survey'|'result';
type Draft={stage:Stage;index:number;answers:SurveyAnswers;period:SurveyPeriod};
const initial:Draft={stage:'intro',index:0,answers:{},period:'recent-3m'};
const total=()=>activeSurveyItems().length;
const hasProgress=(d:Draft)=>d.stage!=='intro'||Object.keys(d.answers).length>0;
const stageLabel=(d:Draft)=>d.stage==='survey'?`설문 ${d.index+1} / ${total()}`:d.stage==='result'?'결과':'설문 안내';
function restore(raw:Draft):Draft{
 const answers=cleanAnswers(raw?.answers);
 const stage:Stage=raw?.stage==='result'&&surveyComplete(answers)?'result':raw?.stage==='survey'?'survey':'intro';
 return {stage,index:Number.isInteger(raw?.index)?Math.max(0,Math.min(raw.index,total()-1)):0,answers,period:raw?.period==='since-start'?'since-start':'recent-3m'};
}

/**
 * BUSINESS STYLE — the operating-style test as its own optional service. Same 20 questions, same
 * five-circle answers and the same per-area calculation as before; no PLAYER step bar, its own
 * progress only, and it never touches a PLAYER or STARTER draft.
 */
export function StyleApp(){
 const router=useRouter();
 const [d,setD]=useState<Draft>(initial);
 const [restored,setRestored]=useState(false);
 const [pending,setPending]=useState<SavedProgress<Draft>|null>(null);
 const [savedAt,setSavedAt]=useState<string|null>(null);
 const [saveFailed,setSaveFailed]=useState(false);
 const root=useRef<HTMLDivElement>(null);
 // Restore once: the login hand-off is consumed when read, so a repeated effect must not run again.
 const restoring=useRef(false);

 useEffect(()=>{
  if(restoring.current)return;
  restoring.current=true;
  const handoff=takeStyleHandoff();
  if(handoff)setD({stage:'result',index:total()-1,answers:handoff.answers,period:handoff.period});
  else{
   const saved=isDraftPreviewMode()?null:loadProgress<Draft>('style');
   if(saved){const draft=restore(saved.data);if(hasProgress(draft))setPending({...saved,data:draft});else clearProgress('style');}
  }
  setRestored(true);
 },[]);
 const saveNow=useCallback((draft:Draft)=>{if(!hasProgress(draft))return;const answered=Object.keys(draft.answers).length;const at=saveProgress('style',draft,{step:stageLabel(draft),name:`${answered} / ${total()}문항 응답`});if(at){setSavedAt(at);setSaveFailed(false);}else setSaveFailed(true);},[]);
 useEffect(()=>{if(!restored||pending||isDraftPreviewMode())return;const t=setTimeout(()=>saveNow(d),400);return ()=>clearTimeout(t);},[d,restored,pending,saveNow]);

 const go=useCallback((stage:Stage)=>{
  setD(x=>({...x,stage}));
  requestAnimationFrame(()=>{window.scrollTo({top:0,behavior:'instant'});root.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus({preventScroll:true});});
 },[]);
 useDiagnosisBack(d.stage!=='intro',()=>{if(d.stage==='result')go('survey');else if(d.stage==='survey'){if(d.index>0)setD(x=>({...x,index:x.index-1}));else go('intro');}},true);
 function restart(){clearProgress('style');setSavedAt(null);setD(initial);requestAnimationFrame(()=>{window.scrollTo({top:0,behavior:'instant'});root.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus({preventScroll:true});});}

 const stage:Stage=d.stage==='result'&&!surveyComplete(d.answers)?'survey':d.stage;
 return <div ref={root} className="finance-dashboard mp-shell diagnosis-studio ds-flow selling-diagnosis pl-root st-root" data-player-flow="" data-style-flow="" data-stage={stage}>
  <DiagnosisHeader mode="style" onChoose={()=>router.push('/tools/')}/>
  {pending?<main className="mp-main pl-main"><ResumeChoice className="pl-resume" title="BUSINESS STYLE" nameLabel="응답" step={pending.step} name={pending.name} savedAt={pending.savedAt}
    onResume={()=>{const draft=pending.data;setPending(null);setSavedAt(pending.savedAt);setD(draft);go(draft.stage);}}
    onRestart={()=>{setPending(null);restart();}}/></main>:
  <main className="mp-main pl-main">
   {stage!=='result'&&<ProgressSaveBar className="pl-savebar" savedAt={savedAt} failed={saveFailed} onSave={()=>saveNow(d)}/>}
   {stage==='intro'&&<SurveyIntro period={d.period} onPeriod={period=>setD(x=>({...x,period}))} onStart={()=>go('survey')} onBack={()=>router.push('/tools/')}/>}
   {stage==='survey'&&<SurveyFlow answers={d.answers} index={d.index} onIndex={index=>setD(x=>({...x,index}))} onAnswer={(id,a)=>setD(x=>({...x,answers:{...x.answers,[id]:a}}))} onDone={()=>go('result')} onExit={()=>go('intro')}/>}
   {stage==='result'&&<StyleResult answers={d.answers} period={d.period} onBack={()=>{setD(x=>({...x,index:total()-1}));go('survey');}} onRestart={restart}/>}
  </main>}
 </div>;
}

function StyleResult({answers,period,onBack,onRestart}:{answers:SurveyAnswers;period:SurveyPeriod;onBack:()=>void;onRestart:()=>void}){
 const style=useMemo(()=>operatingStyle(answers),[answers]);
 const bars=useMemo(()=>storedStyle(style),[style]);
 // One record per finished result: saving twice keeps the same id, so it is never saved twice.
 const record=useMemo(()=>styleRecord(answers,period),[answers,period]);
 const {signedIn,owner,styles}=useSavedDiagnoses();
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const lock=useRef(false);
 const saved=!!record&&styles.some(r=>r.id===record.id);
 async function run(task:()=>Promise<void>,done:string){
  if(lock.current)return;lock.current=true;setBusy(true);setMessage('');
  try{await task();setMessage(done);}catch(e){setMessage(e instanceof Error?e.message:'다시 시도해 주세요.');}finally{lock.current=false;setBusy(false);}
 }
 const write=(change:(latest:StyleRecord[])=>StyleRecord[])=>{
  if(isDraftPreviewMode())throw Error('편집 미리보기에서는 저장하지 않습니다.');
  const client=memberBrowserClient();
  if(!client||!owner)throw Error('로그인 상태를 확인해 주세요.');
  return updateStyleRecords(client as unknown as Parameters<typeof updateStyleRecords>[0],owner,change);
 };
 return <section className="pl-stage pl-style-result st-result" aria-labelledby="st-result-title">
  <p className="pl-eyebrow">BUSINESS STYLE · RESULT</p>
  <h1 id="st-result-title" tabIndex={-1} className="pl-display"><span>나의 사업 운영 스타일.</span></h1>
  <ul className="st-leans" aria-label="영역별 운영 스타일">{PART_ORDER.map(p=><li key={p}><small>{SURVEY_PARTS[p].label}</small><b data-empty={style[p].lean===null||undefined}>{leanName(p,style[p])}</b></li>)}</ul>
  <p className="pl-lead">{SURVEY_PERIODS[period]} 동안의 사업 운영 방식에 대한 응답을 바탕으로, 영역마다 어느 쪽에 더 가까운지 정리했습니다.</p>
  <StyleBars style={bars}/>
  <p className="pl-quiet">퍼센트는 응답이 어느 쪽에 가까운지를 나타내는 운영 방식의 상대적인 경향입니다. 사업 역량이나 경영 능력, 성공 가능성을 평가한 점수가 아니며 어느 한쪽이 더 좋은 방식이라는 의미도 아닙니다.</p>
  <div className="st-actions">
   {signedIn?<button type="button" className="mp-primary" disabled={busy||saved||!record} onClick={()=>void run(()=>write(latest=>addStyleRecord(latest,record!)),'✓ 결과를 저장했습니다. 내 계정의 ‘내 진단서’에서도 다시 볼 수 있어요.')}>{saved?'저장 완료':'결과 저장하기'}</button>
    :<Link className="mp-primary" href="/store/login/" onClick={event=>{try{styleHandoff(answers,period);saveMemberReturn();}catch{event.preventDefault();setMessage('로그인 복귀를 위해 브라우저 임시 저장을 허용하세요.');}}}>결과 저장하기</Link>}
   <button type="button" className="mp-secondary" onClick={()=>{if(confirm('응답을 지우고 처음부터 다시 진단할까요? 저장한 결과는 그대로 남아요.'))onRestart();}}><RotateCcw size={16} aria-hidden="true"/>다시 진단하기</button>
  </div>
  <p className="st-status" role="status">{busy?'처리 중…':message||(!signedIn?'저장하려면 로그인하세요. 30분 안에 이 탭으로 돌아오면 결과가 그대로 복원됩니다.':styles.length>=MAX_STYLE_RECORDS&&!saved?`저장한 결과가 이미 ${MAX_STYLE_RECORDS}개예요. 아래에서 하나를 삭제하면 새로 저장할 수 있어요.`:'')}</p>
  {signedIn&&styles.length>0&&<details className="st-saved sr-library"><summary>저장한 결과 {styles.length}개</summary><StyleLibrary records={styles} heading={false} busy={busy} onDelete={r=>void run(()=>write(latest=>latest.filter(x=>x.id!==r.id)),'저장한 결과를 삭제했습니다.')}/></details>}

  <section className="pl-transition st-next" aria-label="다음 진단">
   <h2><span>나의 사업 스타일을 알아봤다면,</span><em>이제 사업의 현재를 확인해 보세요.</em></h2>
   <div className="st-next-links">
    <Link href="/tools/start/"><small>첫 판매를 준비하고 있다면</small><b>STARTER 상품 진단하기</b><ArrowUpRight size={22} aria-hidden="true"/></Link>
    <Link href="/tools/player/"><small>이미 사업을 운영하고 있다면</small><b>PLAYER 사업 진단하기</b><ArrowUpRight size={22} aria-hidden="true"/></Link>
   </div>
   <p className="pl-quiet">사업 스타일 결과가 없어도 STARTER와 PLAYER는 바로 이용할 수 있어요.</p>
   <div className="pl-nav"><button type="button" className="mp-secondary pl-back" onClick={onBack} data-diagnosis-back><ArrowLeft size={17} aria-hidden="true"/>마지막 질문</button><span/></div>
  </section>
 </section>;
}

