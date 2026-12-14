'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {StarterReport,Rediagnose,handoff} from './starter-report';
import {num,day,won} from '@/lib/starter-document';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {downloadDiagnosis,type DiagnosisDocument} from '@/lib/diagnosis-document';
import {saveMemberReturn} from '@/lib/member-return';
import {isDraftPreviewMode} from '@/lib/draft-preview-stage';
import {encodeDiagnoses,decodeDiagnoses} from '@/lib/diagnosis-storage';
import {playerHandoff} from '@/lib/player/document';
import {PlayerReport} from './player/player-report';
import {StyleLibrary} from './style/style-library';
import {STYLE_METADATA_KEY,readStyleRecords,updateStyleRecords,type StyleRecord} from '@/lib/business-style';

/** Re-open a saved PLAYER report as a new diagnosis; the saved record is never overwritten. */
function PlayerRediagnose({record}:{record:DiagnosisDocument}){
 const [failed,setFailed]=useState(false);
 return <><button type="button" className="mp-secondary" onClick={()=>{try{playerHandoff(record);location.assign((process.env.NEXT_PUBLIC_BASE_PATH||'')+'/tools/player/');}catch{setFailed(true);}}}>다시 진단하기</button>{failed&&<p role="alert">브라우저 임시 저장 권한을 확인해 주세요.</p>}</>;
}
const playerLine=(r:DiagnosisDocument)=>{const s=r.player!;const g=s.results.goal,p=s.results.profit;return `PLAYER · ${day(r.createdAt)} · 현재 연매출 ${won(g.current)} · 목표 연매출 ${won(g.target)} · ${g.months}개월 · ${p.partial?'입력 비용 기준 ':''}이익률 ${p.profitRate===null?'—':num(p.profitRate)+'%'}`;};
export function useSavedDiagnoses(){
 const [owner,setOwner]=useState<string>();
 const [saved,setSaved]=useState<DiagnosisDocument[]>([]),[signedIn,setSignedIn]=useState(false);
 /** BUSINESS STYLE results: a separate metadata key, never mixed into the three reports. */
 const [styles,setStyles]=useState<StyleRecord[]>([]);
 useEffect(()=>{if(isDraftPreviewMode())return;const client=memberBrowserClient();if(!client)return;let active=true,revision=0;const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{if(active){setOwner(session?.user.id);setSignedIn(!!session?.user);setSaved([]);setStyles(readStyleRecords(session?.user.user_metadata?.[STYLE_METADATA_KEY]));const currentRevision=++revision;void decodeDiagnoses(session?.user.user_metadata?.kitsnode_diagnoses).then(rows=>{if(active&&revision===currentRevision)setSaved(rows);});}});return()=>{active=false;subscription.unsubscribe();};},[]);
 return {saved,signedIn,owner,setSaved,styles};
}
export function DiagnosisDownload({snapshot,report,trailingAction,libraryTrigger,onLibraryOpenChange,onCountChange}:{snapshot?:DiagnosisDocument;libraryTrigger?:ReactNode;onCountChange?:(count:number|null)=>void;onLibraryOpenChange?:(open:boolean)=>void;report?:Omit<DiagnosisDocument,'version'|'id'|'createdAt'>;trailingAction?:ReactNode}){
 const {saved,signedIn,owner,styles}=useSavedDiagnoses();
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{onCountChange?.(signedIn?saved.length:null);},[signedIn,saved.length,onCountChange]);
 const library=useRef<HTMLDialogElement>(null);
 const [view,setView]=useState<string>();
 const [filter,setFilter]=useState<'all'|'starter'|'player'>('all');
 const detail=useRef<HTMLDialogElement>(null);
 const viewed=saved.find(r=>r.id===view);
 const lock=useRef(false);
 const current=():DiagnosisDocument=>{
  if(snapshot)return snapshot;
  if(!report)throw Error('진단 결과가 없습니다.');
  return {...report,version:1,id:crypto.randomUUID(),createdAt:new Date().toISOString()};
 };
 async function run(task:()=>Promise<void>){
  if(lock.current)return;
  lock.current=true;setBusy(true);setMessage('');
  try{await task();}catch(e){setMessage(e instanceof Error?e.message:'다시 시도해 주세요.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function update(removeId?:string){
  if(isDraftPreviewMode())throw Error('편집 미리보기에서는 저장하지 않습니다.');
  const client=memberBrowserClient();
  if(!client||!owner)throw Error('로그인 상태를 확인해 주세요.');
  const write=async()=>{
   const {data,error}=await client.auth.getUser();
   if(error||data.user?.id!==owner)throw Error('로그인 계정을 확인해 주세요.');
   const raw=data.user.user_metadata.kitsnode_diagnoses;
   const latest=await decodeDiagnoses(raw);
   if(raw&&!latest.length&&raw!==await encodeDiagnoses([])&&!(Array.isArray(raw)&&!raw.length))throw Error('기존 기록을 읽지 못해 저장을 중단했습니다.');
   if(!removeId&&latest.some(r=>r.id===snapshot?.id))throw Error('이미 저장한 진단서입니다.');
   if(!removeId&&latest.length>=3)throw Error('최대 3개까지 저장할 수 있어요. 기존 진단서를 삭제한 뒤 다시 시도하세요.');
   const next=removeId?latest.filter(r=>r.id!==removeId):[{...current(),savedAt:new Date().toISOString()},...latest];
   const encoded=await encodeDiagnoses(next);
   const session=await client.auth.getSession();
   if(session.data.session?.user.id!==owner)throw Error('로그인 계정이 변경되었습니다.');
   const result=await client.auth.updateUser({data:{kitsnode_diagnoses:encoded}});
   if(result.error||result.data.user?.id!==owner||result.data.user.user_metadata.kitsnode_diagnoses!==encoded)throw Error(result.error?.message??'저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
   setMessage(removeId?'진단서를 삭제했습니다.':'✓ 진단서 저장 완료 · 내 진단서에서 다시 확인할 수 있습니다.');
  };
  if(navigator.locks)await navigator.locks.request('kitsnode-reports-'+owner,write);else await write();
 }
 async function removeStyle(id:string){
  if(isDraftPreviewMode())throw Error('편집 미리보기에서는 저장하지 않습니다.');
  const client=memberBrowserClient();
  if(!client||!owner)throw Error('로그인 상태를 확인해 주세요.');
  await updateStyleRecords(client as unknown as Parameters<typeof updateStyleRecords>[0],owner,latest=>latest.filter(r=>r.id!==id));
  setMessage('사업 스타일 결과를 삭제했습니다.');
 }
 const collecting=report?.analysis?.ads?.status==='loading';
 useEffect(()=>{setView(undefined);detail.current?.close();setMessage('');},[owner]);
 if(!report&&!signedIn&&!libraryTrigger)return null;
 const savedList=<div className="sr-library"><h3>내 진단서 · 최대 3개</h3><p>지금까지 분석한 상품과 사업의 기록을 확인하세요.</p>
 {saved.length>0&&<div className="sr-filter" role="group" aria-label="진단 유형">{([['all','전체'],['starter','STARTER'],['player','PLAYER']] as const).map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div>}
 {saved.length===0&&<p>아직 저장된 진단서가 없습니다. <Link href="/tools/start/">상품 진단 시작하기 →</Link> <Link href="/tools/player/">사업 성장 진단 시작하기 →</Link></p>}
 {[...saved].sort((a,b)=>(b.savedAt??b.createdAt).localeCompare(a.savedAt??a.createdAt)).filter(r=>filter==='all'||(filter==='player'?!!r.player:!r.player)).map(r=><section key={r.id}>
 <strong>{r.name}</strong>{r.player?<p>{playerLine(r)}</p>:<p>{r.starter?'STARTER':'이전 진단'} · {day(r.createdAt)} · 판매가 {won(r.price??r.sales/r.quantity)} · {num(r.quantity)}개 · {r.months>0?r.months+'개월':'기간 미설정'} · 예상 이익 {won(r.profit)}</p>}
 <div className="sr-actions"><button onClick={()=>{setView(r.id);detail.current?.showModal();}}>진단서 보기</button>
 <button disabled={busy} onClick={()=>void run(()=>downloadDiagnosis(r))}>PDF 다운로드</button>
 {r.starter&&<Rediagnose record={r}/>}
 {r.player&&<PlayerRediagnose record={r}/>}
 <button disabled={busy} onClick={()=>{if(confirm(r.name+' 진단서를 삭제할까요?'))void run(()=>update(r.id));}}>삭제하기</button></div></section>)}
 {styles.length>0&&<StyleLibrary records={styles} busy={busy} onDelete={r=>void run(()=>removeStyle(r.id))}/>}
 <dialog className="sr-dialog" ref={detail} onClose={()=>setView(undefined)}><button onClick={()=>detail.current?.close()} data-diagnosis-back>닫기 ×</button>
 {viewed?.player&&<PlayerReport key={viewed.id} s={viewed.player} createdAt={viewed.createdAt} consult={false} previous={(()=>{const older=saved.filter(r=>r.player&&r.id!==viewed.id&&r.createdAt<viewed.createdAt&&r.name.trim()===viewed.name.trim()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];return older?{snapshot:older.player!,createdAt:older.createdAt}:null;})()} actions={<div className="sr-actions"><button disabled={busy} onClick={()=>void run(()=>downloadDiagnosis(viewed))}>PDF 다운로드</button><PlayerRediagnose record={viewed}/>{message&&<p>{message}</p>}</div>}/>}
 {viewed&&!viewed.player&&<StarterReport key={viewed.id} record={viewed}><button disabled={busy} onClick={()=>void run(()=>downloadDiagnosis(viewed))}>PDF 다운로드</button>{message&&<p>{message}</p>}</StarterReport>}</dialog>
 </div>;
 if(snapshot)return <div className="sr-save">
 <div className="sr-actions">{signedIn?<button className="mp-primary" disabled={busy||saved.some(r=>r.id===snapshot.id)} onClick={()=>void run(()=>update())}>{saved.some(r=>r.id===snapshot.id)?'저장 완료':'진단서 저장하기'}</button>:<Link className="mp-primary" href="/store/login/" onClick={event=>{try{if(snapshot.player)playerHandoff(snapshot,true);else handoff(snapshot,true);saveMemberReturn();}catch{event.preventDefault();setMessage('로그인 복귀를 위해 브라우저 임시 저장을 허용하세요.');}}}>진단서 저장하기</Link>}
 <button className="mp-secondary" disabled={busy} onClick={()=>void run(()=>downloadDiagnosis(snapshot))}>PDF 다운로드</button></div>
 <p role="status">{busy?'처리 중…':message||(!signedIn?'저장하려면 로그인하세요. 현재 탭에서 30분 이내 복귀하면 결과가 복원됩니다.':'')}</p>
 {signedIn&&<details><summary>내 진단서</summary>{savedList}</details>}</div>;
 if(libraryTrigger)return <>
  <button type="button" className="ds-choice-card ds-shortcut-card" aria-label="저장한 진단서 보기" aria-haspopup="dialog" onClick={()=>{library.current?.showModal();onLibraryOpenChange?.(true);}}>{libraryTrigger}</button>
  <dialog className="mp-signup-dialog ds-library-dialog" ref={library} aria-labelledby="ds-library-title" aria-describedby={signedIn?undefined:'ds-library-auth-description'} onClose={()=>onLibraryOpenChange?.(false)}>
   <button type="button" className="mp-signup-close" aria-label="닫기" data-diagnosis-back onClick={()=>library.current?.close()}>×</button>
   <h2 id="ds-library-title">{signedIn?'내 진단서':'로그인 또는 회원가입'}</h2>
   {signedIn?savedList:<>
    <p id="ds-library-auth-description">저장한 진단서를 보려면 로그인해 주세요.</p>
    <div className="ds-library-links">
     <Link className="mp-primary" href="/store/login/" onClick={saveMemberReturn}>로그인</Link>
     <Link className="mp-secondary" href="/store/signup/" onClick={saveMemberReturn}>회원가입</Link>
    </div>
   </>}
   {message&&<p role="status">{message}</p>}
  </dialog>
 </>;
 return <section className="ds-diagnosis-download" aria-label="진단서 다운로드 및 보관">{report&&<div className="mp-actions"><button className="mp-primary" disabled={busy||collecting} onClick={()=>void run(()=>downloadDiagnosis(current()))}>{collecting?'분석 중…':busy?'진단서 처리 중…':'진단서 다운로드'}</button>{signedIn?<button className="mp-secondary" disabled={busy||collecting} onClick={()=>void run(()=>update())}>진단서 저장</button>:<Link className="mp-secondary" href="/store/login/" onClick={saveMemberReturn} aria-label="로그인 후 진단서 저장">진단서 저장</Link>}{trailingAction}</div>}{message&&<p role="status">{message}</p>}{signedIn&&savedList}</section>;
}
