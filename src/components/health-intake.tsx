"use client";
import { useEffect, useState, type FormEvent } from 'react';
import { isDraftPreviewMode, useDraftPreviewStage } from '@/lib/draft-preview-stage';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { consultationEndpoint } from '@/lib/consultation-api';
import { analyzeAgencyWeek, type AgencyWeekInput } from '@/lib/agency-week';
import { won, num } from '@/lib/calculator';
export type IntakeAnswers={store:boolean|null;ads:boolean|null;agency:boolean|null;satisfaction:string};
type Screen='store'|'consulting'|'contact'|'ads'|'ad-example'|'agency'|'agency-check';
const weeklyFields=[['cost','상품 원가(개당)','원'],['price','판매가(개당)','원'],['units','1주일 전체 판매 수량','개'],['adSpend','1주일 광고 매체 집행비','원'],['agencyFee','1주일 광고대행 수수료','원'],['feePercent','판매 수수료율','%'],['shipping','판매자 부담 배송비(개당)','원'],['other','포장·기타 비용(개당)','원'],['adUnits','같은 1주일 광고 구매완료 수량','개']] as const;
function AgencyCheck(){
  const [draft,setDraft]=useState<Record<(typeof weeklyFields)[number][0],string>>({cost:'',price:'',units:'',adSpend:'',agencyFee:'0',feePercent:'0',shipping:'0',other:'0',adUnits:''});
  const [report,setReport]=useState<ReturnType<typeof analyzeAgencyWeek>|null>(null);
  const [error,setError]=useState('');
  function submit(e:FormEvent){e.preventDefault();setReport(null);try{if(['price','cost','units','adSpend'].some(k=>!draft[k as keyof typeof draft].trim()))throw new Error('원가·판가·주간 판매 수량·광고 집행비를 입력하세요.');const input={...Object.fromEntries(Object.entries(draft).map(([k,v])=>[k,Number(v)])),adUnits:draft.adUnits.trim()===''?null:Number(draft.adUnits)} as AgencyWeekInput;setReport(analyzeAgencyWeek(input));setError('');}catch(e){setError(e instanceof Error?e.message:'입력값을 확인하세요.');}}
  return <><span className="hc-eyebrow">AGENCY CHECK · 7 DAYS</span><h2>지금 광고, 이익을 남기고 있나요?</h2><p>같은 상품·같은 1주일의 판매와 지출을 입력해 주세요.</p><form onSubmit={submit} className="hc-branch-form"><div className="hc-fields">{weeklyFields.map(([key,label,unit])=><label key={key}>{label}{key==='adUnits'&&' · 선택'}<div className="hc-unit"><input aria-label={label} type="number" min="0" step={key==='units'||key==='adUnits'?'1':'any'} value={draft[key]} onChange={e=>{setDraft({...draft,[key]:e.target.value});setReport(null);}}/><small>{unit}</small></div></label>)}</div><p className="hc-note">매체 집행비와 대행 수수료를 중복 입력하지 마세요. 전체 판매에는 자연 유입도 포함됩니다. 광고 구매완료 수량이 있어야 광고에 귀속된 기여이익을 별도로 확인할 수 있습니다.</p>{error&&<p role="alert" className="hc-error">{error}</p>}<button type="submit" className="hc-primary">현재 광고 점검하기 <ArrowRight size={16}/></button></form>{report&&<section className="hc-branch-result" aria-label="대행 광고 주간 점검 결과"><h3>{report.margin<=0?'상품 비용 구조 개선이 먼저입니다':report.adContribution===null?'전체 손익은 확인했어요. 광고 성과는 추가 자료가 필요합니다.':report.adContribution<0?'광고 구매완료 매출 기준, 지출 회수가 부족합니다':report.adContribution===0?'광고 구매완료 매출 기준, 손익분기 수준입니다':'광고 구매완료 매출 기준, 기여이익이 남습니다'}</h3><div className="hc-stats">{[['주간 전체 매출',won(report.revenue)],['광고비 + 대행 수수료',won(report.spend)],['판매 1개당 공헌이익',won(report.margin)],['전체 판매 기준 기여이익',won(report.weekContribution)],['광고 구매완료 기준 기여이익',report.adContribution===null?'자료 필요':won(report.adContribution)],['광고 ROAS',report.roas===null?'계산 불가':num(report.roas)+'%']].map(([label,value])=><div className="hc-stat" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><p>{report.breakEvenUnits===null?'개당 공헌이익이 0 이하여서 판매량 확대만으로 광고 지출을 회수할 수 없습니다.':`입력한 광고비·대행 수수료를 회수하려면 계산상 최소 ${num(report.breakEvenUnits)}개 판매가 필요합니다.`}</p><p className="hc-note">광고 구매완료 집계는 광고가 없었을 때의 추가 매출을 뜻하지 않습니다. 이 수치만으로 대행사의 역량을 확정하지 않습니다. 세금·환불·고정비·미입력 비용은 제외됩니다.</p></section>}</>;
}
export function ConsultationForm({diagnosis}:{diagnosis?:string}={}){
  const [share,setShare]=useState(false);
  const [contact,setForm]=useState({store:'',company:'',nameRole:'',phone:''});const [consent,setConsent]=useState(false);const [saved,setSaved]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const form={...contact,...(share&&diagnosis?{answers:{goal:diagnosis}}:{})};
  const previewStage=useDraftPreviewStage('/tools/consultation/');
  const shownError=previewStage==='consultation-invalid'?'상호명, 이름 및 직급, 연락처를 입력해 주세요.':previewStage==='consultation-failed'?'접수 결과를 확인하지 못했습니다. 서버에는 이미 접수됐을 수 있으니, 중복 접수를 피하려면 다시 보내기 전에 문의해 주세요.':previewStage?'':error;
  const shownBusy=previewStage==='consultation-sending'||(!previewStage&&busy);
  const shownSaved=previewStage==='consultation-success'?'예시':previewStage?'':saved;
  async function submit(e:FormEvent){
    e.preventDefault();if(busy||isDraftPreviewMode())return;setSaved('');setError('');setBusy(true);
    const uncertain='접수 결과를 확인하지 못했습니다. 서버에는 이미 접수됐을 수 있으니, 중복 접수를 피하려면 다시 보내기 전에 문의해 주세요.';
    let requestStarted=false;
    try{
      if(!form.company.trim()||!form.nameRole.trim()||!form.phone.trim())throw new Error('상호명, 이름 및 직급, 연락처를 입력해 주세요.');
      if(!consent)throw new Error('상담을 위한 개인정보 수집에 동의해 주세요.');
      const endpoint=consultationEndpoint();requestStarted=true;
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',body:JSON.stringify({...form,consent}),signal:AbortSignal.timeout(15000)});
      const data=await response.json().catch(()=>null);
      if(!response.ok){const message=[400,422].includes(response.status)&&data&&typeof data.error==='string'&&data.error.trim()?data.error:null;throw new Error(message||uncertain);}
      if(!data||typeof data.id!=='string'||!data.id.trim())throw new Error(uncertain);
      setSaved(data.id);setForm({store:'',company:'',nameRole:'',phone:''});setConsent(false);
    }catch(e){setError(requestStarted&&e instanceof Error&&(e.name==='TimeoutError'||e.name==='AbortError'||e instanceof TypeError)?uncertain:e instanceof Error?e.message:uncertain);}
    finally{setBusy(false);}
  }
  return <><span className="hc-eyebrow">CONSULTING</span><h2>상담을 위한 정보를 남겨주세요.</h2><form className="hc-branch-form" onSubmit={submit} noValidate data-preview-stage={previewStage || undefined}><div className="hc-fields">{([['store','스마트스토어 링크','url'],['company','상호명','text'],['nameRole','이름 및 직급','text'],['phone','연락처','tel']] as const).map(([key,label,type])=><label key={key}>{label}{key==='store'?' · 미운영 시 생략 가능':' *'}<input aria-label={label} type={type} maxLength={key==='store'?1000:100} disabled={shownBusy} value={form[key]} onChange={e=>{setForm({...contact,[key]:e.target.value});setSaved('');}} placeholder={key==='store'?'https://smartstore.naver.com/…':key==='nameRole'?'홍길동 / 대표':key==='phone'?'010-0000-0000':''}/></label>)}</div>{diagnosis&&<><p>{diagnosis}</p><label><input type="checkbox" checked={share} disabled={shownBusy} onChange={e=>setShare(e.target.checked)}/>위 진단 요약을 상담 담당자에게 제공하는 데 동의합니다 (선택).</label></>}<p className="hc-note">수집 항목: 스토어 링크(선택), 상호명, 이름·직급, 연락처. 목적: 상담 연락과 신청 관리. 신청 정보는 관리자만 조회하며 상담 목적 달성 시 삭제합니다. 동의를 거부할 수 있으나 상담 접수는 제한됩니다.</p><label style={{display:'flex',alignItems:'center',gap:10}}><input type="checkbox" checked={consent} disabled={shownBusy} onChange={e=>setConsent(e.target.checked)} style={{width:18,height:18}}/>상담을 위한 개인정보 수집·이용에 동의합니다.</label>{shownError&&<p className="hc-error" role="alert">{shownError}</p>}<button type="submit" className="hc-primary" disabled={shownBusy}>{shownBusy?'접수 중…':'상담 신청하기'} <ArrowRight size={16}/></button>{shownSaved&&<p role="status">상담 신청이 접수되었습니다. 접수번호: {shownSaved}</p>}</form></>;
}
export function HealthIntake({answers,onChange,onComplete}:{answers:IntakeAnswers;onChange:(value:IntakeAnswers)=>void;onComplete:()=>void}){
  const [screen,setScreen]=useState<Screen>('store');
  const previewStage = useDraftPreviewStage('/tools/start/');
  useEffect(()=>{if(previewStage?.startsWith('intake-'))setScreen(previewStage.slice(7) as Screen);},[previewStage]);
  function choose(value:boolean){
    if(screen==='store'){onChange({store:value,ads:null,agency:null,satisfaction:''});setScreen(value?'ads':'consulting');}
    else if(screen==='ads'){onChange({...answers,ads:value,agency:null,satisfaction:''});setScreen(value?'agency':'ad-example');}
    else if(screen==='agency'){onChange({...answers,agency:value,satisfaction:value?'주간 점검':''});if(value)setScreen('agency-check');else onComplete();}
  }
  const question=screen==='store'||screen==='ads'||screen==='agency';
  const title=screen==='store'?'스마트스토어를 운영해 본 적이 있나요?':screen==='ads'?'지금까지 광고를 집행해 본 경험이 있으신가요?':'현재 광고는 어떤 방식으로 운영하고 계신가요?';
  const options:readonly [string,boolean][]=screen==='store'?[['O · 운영해 봤어요',true],['X · 아직 없어요',false]]:screen==='ads'?[['O · 집행한 경험이 있어요',true],['X · 아직 없어요',false]]:[['직접 운영하고 있습니다.',false],['광고대행사를 통해 운영하고 있습니다.',true]];
  const current=screen==='store'?answers.store:screen==='ads'?answers.ads:answers.agency;
  function previous(){setScreen(screen==='contact'?'consulting':screen==='consulting'||screen==='ads'?'store':screen==='agency-check'?'agency':'ads');}
  function next(){if(screen==='store'&&answers.store!==null)setScreen(answers.store?'ads':'consulting');else if(screen==='ads'&&answers.ads!==null)setScreen(answers.ads?'agency':'ad-example');else if(screen==='agency'&&answers.agency!==null){if(answers.agency)setScreen('agency-check');else onComplete();}}
  const valid=screen==='store'?answers.store!==null:screen==='ads'?answers.ads!==null:answers.agency!==null;
  return <section className="hc-card hc-intake-slide" id="intake" data-preview-stage={`intake-${screen}`}><style>{`.hc-branch-placeholder{display:grid;place-items:center;min-height:250px;border:1px dashed #aebeda;border-radius:16px;background:#f1f5fc;color:#627b9f;margin:26px 0;text-align:center;padding:25px}.hc-branch-form{margin-top:25px}.hc-branch-form>.hc-primary{margin-top:20px}.hc-branch-result{margin-top:28px;border-top:1px solid #dfe7f4;padding-top:25px}.hc-branch-result .hc-stats{margin:22px 0}.hc-branch-result h3{font-size:21px;line-height:1.6}.hc-branch-actions{display:flex;gap:12px;flex-wrap:wrap;margin:24px 0}.hc-slide-nav{margin-top:25px}.hc-branch-headline{font-size:32px!important;line-height:1.5!important;margin-top:16px!important}@media(max-width:560px){.hc-branch-headline{font-size:25px!important}.hc-branch-placeholder{min-height:180px}.hc-branch-result .hc-stats{grid-template-columns:1fr 1fr}}`}</style>
    {question?<><span className="hc-eyebrow">YOUR SITUATION</span><div className="hc-slide-body" key={screen}><span className="hc-slide-number">{screen==='store'?'01':screen==='ads'?'02':'03'}</span><h2>{title}</h2><p>답변을 선택하면 다음 화면으로 넘어갑니다.</p><div className="hc-slide-options">{options.map(([label,value])=><button type="button" key={label} aria-pressed={current===value} onClick={()=>choose(value)}>{current===value&&<Check size={18}/>}<span>{label}</span><ArrowRight size={18}/></button>)}</div></div></>:screen==='consulting'?<><span className="hc-eyebrow">WITH KITSNODE</span><h2 className="hc-branch-headline">단 3년 만에<br/>연매출 140억 브랜드로</h2><p>광고뿐만이 아니라 컨설팅을 받아보세요.</p><div className="hc-branch-placeholder" role="img" aria-label="브랜드 컨설팅 사례 이미지 준비 영역">브랜드 컨설팅 사례 이미지 영역</div><button className="hc-primary" type="button" onClick={()=>setScreen('contact')}>상담하러 가기 <ArrowRight size={17}/></button></>:screen==='contact'?<ConsultationForm/>:screen==='ad-example'?<><span className="hc-eyebrow">GROW WITH ADS</span><h2 className="hc-branch-headline">광고를 써서<br/>이 정도 매출을 올려보세요.</h2><div className="hc-branch-placeholder" role="img" aria-label="브랜드 광고 데이터 이미지 준비 영역">브랜드 광고 데이터</div><p className="hc-note">이미지와 실제 광고 데이터가 들어갈 자리입니다. 현재 매출 수치나 성과 보장값은 표시하지 않습니다.</p><div className="hc-branch-actions"><button className="hc-primary" type="button" onClick={onComplete}>내 상품 광고비 계산하기 <ArrowRight size={17}/></button><button className="hc-secondary" type="button" onClick={()=>setScreen('contact')}>상담하러 가기 <ArrowRight size={17}/></button></div></>:<AgencyCheck/>}
    <div className="hc-slide-nav"><button type="button" aria-label="이전 질문" disabled={screen==='store'} onClick={previous}><ArrowLeft size={22}/></button>{question&&<span>{screen==='store'?'1':screen==='ads'?'2':'3'} / 3</span>}{question&&<button type="button" aria-label="다음 질문" disabled={!valid} onClick={next}><ArrowRight size={22}/></button>}</div>
  </section>;
}
