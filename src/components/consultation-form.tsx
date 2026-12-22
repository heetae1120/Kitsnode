'use client';
import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import Link from 'next/link';
import {consultationEndpoint} from '@/lib/consultation-api';
import {isDraftPreviewMode} from '@/lib/draft-preview-stage';
import './consultation-form.css';

type Report = {
  name: string;
  type: 'STARTER' | 'PLAYER';
  metrics: [string, string][];
  checks: string[];
  plan?: string;
  view: () => void;
};
type Props = {
  titleId?: string;
  diagnosis?: string;
  report?: Report;
  details?: {stage?: string; pains?: string};
  support?: string[];
  children?: ReactNode;
};
const fields = [
  ['company','상호명','organization','text',100],
  ['name','이름','name','text',96],
  ['role','직급','organization-title','text',96],
  ['phone','연락처','tel','tel',25],
  ['store','브랜드 또는 판매 채널 링크','url','url',1000],
] as const;

export function ConsultationForm({titleId, diagnosis, report, details, support, children}: Props) {
  const [contact,setForm]=useState({company:'',name:'',role:'',phone:'',store:'',note:''});
  const [consent,setConsent]=useState(false);
  const [share,setShare]=useState(false);
  const [saved,setSaved]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [retryConfirmed,setRetryConfirmed]=useState(false);
  const needsConfirmation=error.startsWith('접수 여부 확인 불가');
  const lock=useRef(false);
  const title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{title.current?.focus();title.current?.scrollIntoView({block:'start'});},[]);
  const answers={
    ...(contact.note.trim()?{consultationNote:contact.note.trim()}:{}),
    ...(support?.length?{support}:{}),
    ...(share&&diagnosis?{goal:diagnosis,...details}:{}),
  };
  const form={company:contact.company.trim(),nameRole:[contact.name.trim(),contact.role.trim()].join(' / '),
    phone:contact.phone.trim(),store:contact.store.trim(),consent,answers};
  async function submit(e:FormEvent){
    e.preventDefault();
    if(lock.current||busy||saved||(needsConfirmation&&!retryConfirmed)||isDraftPreviewMode())return;
    lock.current=true;
    setRetryConfirmed(false);
    setError('');setBusy(true);
    const uncertain='접수 여부 확인 불가. 서버에는 이미 접수됐을 수 있으니 다시 보내기 전에 접수 여부를 문의해 주세요.';
    let requestStarted=false;
    try{
      if(!form.company||!contact.name.trim()||!contact.role.trim()||!form.phone)throw Error('상호명, 이름, 직급과 연락처를 입력해 주세요.');
      if(form.nameRole.length>100)throw Error('이름과 직급을 합쳐 97자 이내로 입력해 주세요.');
      if(!/^\+?[\d\s()\-]{7,25}$/.test(form.phone)||form.phone.replace(/\D/g,'').length<7)throw Error('연락처에 전화번호를 입력해 주세요.');
      if(form.store){
        let link:URL;
        try{link=new URL(form.store);}catch{throw Error('판매 채널 링크에 전체 주소를 입력해 주세요.');}
        if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw Error('판매 채널 링크를 확인해 주세요.');
      }
      if(!consent)throw Error('상담을 위한 개인정보 수집에 동의해 주세요.');
      const endpoint=consultationEndpoint();requestStarted=true;
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',body:JSON.stringify(form),signal:AbortSignal.timeout(15000)});
      const data=await response.json().catch(()=>null);
      if(!response.ok){
        const reason=typeof data?.error==='string'?data.error.trim():'';
        const rejected=[400,403,413,415,422,429].includes(response.status)||reason.includes('아직 접수되지 않았습니다')||reason.includes('아직 신청이 접수되지 않았습니다');
        throw Error(reason&&rejected?'접수 실패. '+reason:uncertain+(reason?' '+reason:''));
      }
      if(typeof data?.id!=='string'||!data.id.trim())throw Error(uncertain);
      setSaved(data.id);
    }catch(e){setError(requestStarted&&e instanceof Error&&(e.name==='TimeoutError'||e.name==='AbortError'||e instanceof TypeError)?uncertain:e instanceof Error?e.message:uncertain);}
    finally{lock.current=false;setBusy(false);}
  }
  return <div className="kn-consult">
    <header><span>KITSNODE CONSULTING</span><h2 id={titleId} ref={title} tabIndex={-1}>진단에서,<br/>실제 성장으로.</h2>
      <p>지금까지의 진단 결과를 바탕으로<br/>당신의 사업에 필요한 전략을 함께 설계합니다.</p></header>
    <div className="kc-columns"><aside><h3>상담에 활용할 진단서</h3>
      {report?<><small>{report.type}</small><h4>{report.name}</h4>
        <dl>{report.metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {(report.checks.length>0||report.plan)&&<details><summary>주요 점검 사항{report.plan?' 및 90일 실행 계획':''}</summary>
          <ul>{report.checks.map((item,i)=><li key={i}>{item}</li>)}</ul>{report.plan&&<p>{report.plan}</p>}</details>}
        <button type="button" className="kc-view" onClick={report.view}>전체 진단서 보기</button></>:<p>연결된 진단서가 없습니다.</p>}
    </aside><form onSubmit={submit}><h3>상담 신청 정보</h3>
      <fieldset disabled={busy||!!saved}><div className="kc-fields">{fields.map(([key,label,auto,type,max])=><label key={key}>{label} <small>{key==='store'?'선택':'필수'}</small>
        <input type={type} required={key!=='store'} autoComplete={auto} maxLength={max} value={contact[key]} onChange={e=>setForm({...contact,[key]:e.target.value})}/></label>)}
        <label>추가 상담 희망 내용 <small>선택</small><textarea maxLength={500} rows={3} value={contact.note} onChange={e=>setForm({...contact,note:e.target.value})}/></label></div>
        {children}
        <div className="kc-agreements"><label><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/>개인정보 수집·이용 동의 (필수)</label>
          <p>상호명, 이름·직급, 연락처는 상담 접수와 연락에 필요합니다. 채널 링크와 상담 내용{support && '·희망 분야'}은 선택 사항입니다. 필수 항목에 동의하지 않으면 신청할 수 없습니다.</p>
          <p>신청 정보는 Supabase(일본 도쿄)에 저장하며 상담 목적을 달성하면 담당자가 삭제합니다. 마케팅에 사용하지 않습니다.{' '}
            <Link href="/privacy/2026-11-23/#consultation" target="_blank" rel="noopener noreferrer"><u>처리 안내 보기 (새 창)</u></Link></p>
          {diagnosis&&<><label><input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/>진단서 요약 제공 동의 (선택)</label>
          <details><summary>공유할 요약 보기</summary>{[diagnosis,details?.stage,details?.pains].filter(Boolean).map((line,i)=><p key={i}>{line}</p>)}</details>
          <p>선택한 경우에만 위 요약을 상담 준비용으로 함께 보냅니다. 공유하지 않아도 신청할 수 있습니다.</p></>}
        </div>
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      {needsConfirmation&&<label className="kc-retry"><input type="checkbox" checked={retryConfirmed} onChange={e=>setRetryConfirmed(e.target.checked)}/>미접수 여부를 확인했으며 다시 신청합니다.</label>}
      <button type="submit" className="mp-primary" disabled={busy||!!saved||(needsConfirmation&&!retryConfirmed)}>{busy?'접수 진행 중…':saved?'접수 완료':'상담 신청하기'}</button>
      <p role="status">{busy?'상담 신청을 보내고 있습니다.':saved?'상담 신청이 접수되었습니다. 접수번호 '+saved:''}</p>
    </form></div>
  </div>;
}
