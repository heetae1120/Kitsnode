'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Copy } from 'lucide-react';
import { consultationEndpoint } from '@/lib/consultation-api';
import styles from './quick-survey-contact.module.css';

type Props = {
  stage: 'sell' | 'prep';
  store: string;
  item: string;
  concern: string;
  answer: string;
  onBack: () => void;
};

const fields = [
  ['company', '상호명', 'organization', '상호가 없다면 ‘준비 중’'],
  ['nameRole', '이름과 직급', 'name', '홍길동 대표'],
  ['phone', '연락처', 'tel', '010-0000-0000'],
] as const;

function publicStore(value: string) {
  const raw = value.trim();
  if (!raw) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    if (!url.hostname.includes('.') || url.username || url.password) return '';
    const link = url.origin + url.pathname;
    return link.length <= 1000 ? link : '';
  } catch {
    return '';
  }
}

export function QuickSurveyContact({ stage, store, item, concern, answer, onBack }: Props) {
  const [availability, setAvailability] = useState<'checking' | 'ready' | 'unavailable' | 'preview'>('checking');
  const [copyNotice, setCopyNotice] = useState('');
  const [contact, setContact] = useState({ company: '', nameRole: '', phone: '' });
  const [consent, setConsent] = useState(false);
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [retry, setRetry] = useState(false);
  const lock = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, [receipt, availability]);

  useEffect(() => {
    if (availability !== 'checking') return;
    const query = new URLSearchParams(window.location.search);
    if (['kits_editor', 'kits_preview', 'kits_preview_session', 'kits_live_editor'].some(key => query.has(key))) {
      setAvailability('preview');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let active = true;
    async function check() {
      try {
        const url = new URL(consultationEndpoint(), window.location.href);
        url.searchParams.set('mode', 'health');
        // The readiness check queries the table without reading any submissions.
        const response = await fetch(url, {
          method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
          referrerPolicy: 'no-referrer', signal: controller.signal,
        });
        const status = response.ok ? await response.json() : null;
        if (active) setAvailability(status?.ready === true ? 'ready' : 'unavailable');
      } catch {
        if (active) setAvailability('unavailable');
      } finally {
        clearTimeout(timer);
      }
    }
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [availability]);

  // Only the displayed context is eligible for sharing. Keep calculation inputs local.
  const link = stage === 'sell' ? publicStore(store) : '';
  const summary = {
    stage: stage === 'sell' ? '판매 중' : '첫 판매 준비',
    pains: concern,
    status: answer,
    category: item.trim(),
  };
  const included = Object.entries(summary).filter(([, value]) =>
    value && value.length <= 500 && !/₩|\d[\d,.\s]*([천만억]\s*)?(원|건)|^\s*[\d,.\s]+$/.test(value)
  );
  const sharedText = [...included.map(([, value]) => value), link].filter(Boolean).join(' · ');
  const copyText = included
    .map(([, value]) => value)
    .filter(value => !/[\p{N}@₩:/]|\.\p{L}|주소|연락처|이메일/u.test(value))
    .join(' · ');

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopyNotice('상담 요약을 복사했어요.');
    } catch {
      setCopyNotice('복사 권한이 없어요. 위 요약을 직접 선택해 복사해 주세요.');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (availability !== 'ready' || lock.current || busy || receipt || (uncertain && !retry)) return;
    const company = contact.company.trim();
    const nameRole = contact.nameRole.trim();
    const phone = contact.phone.trim();
    if (!company || !nameRole) return setError('상호명과 이름, 직급을 입력해 주세요.');
    if (!/^\+?[\d\s()-]{7,25}$/.test(phone) || phone.replace(/\D/g, '').length < 7) {
      return setError('연락받을 전화번호를 확인해 주세요.');
    }
    if (!consent) return setError('상담 신청에는 개인정보 수집·이용 동의가 필요합니다.');
    if (new URLSearchParams(window.location.search).has('kits_preview_session')) {
      return setError('편집 미리보기에서는 상담을 신청할 수 없어요.');
    }
    let endpoint: string;
    try {
      endpoint = consultationEndpoint();
    } catch {
      return setError('미리보기 또는 연결이 준비되지 않은 화면에서는 상담을 신청할 수 없어요.');
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setUncertain(false);
    setRetry(false);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company, nameRole, phone, consent,
          store: share ? link : '',
          answers: share ? Object.fromEntries(included) : {},
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => null);
      const reason = typeof data?.error === 'string' ? data.error.trim() : '';
      if (response.ok && typeof data?.id === 'string' && data.id.trim()) {
        setReceipt(data.id.trim());
      } else if (!response.ok && ([400, 403, 413, 415, 422, 429].includes(response.status) ||
          reason.includes('아직 접수되지 않았습니다') || reason.includes('아직 신청이 접수되지 않았습니다'))) {
        setError(reason || '신청이 접수되지 않았어요. 잠시 후 다시 시도해 주세요.');
      } else {
        setUncertain(true);
      }
    } catch {
      setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (availability !== 'ready') return (
    <section className={styles.contact} data-analytics-survey data-analytics-step="contact">
      <h2 ref={title} tabIndex={-1}>
        {availability === 'checking' ? '상담 접수 가능 여부를 확인하고 있어요.' : '상담할 내용을 정리했어요.'}
      </h2>
      {availability !== 'checking' && <>
        <p>{availability === 'preview'
          ? '편집 미리보기에서는 상담 신청을 받지 않아요.'
          : '지금은 상담 접수에 연결할 수 없어요. 아래 요약을 복사해 두거나 잠시 후 다시 시도해 주세요.'}</p>
        <div className={styles.summary}>
          <strong>상담 요약</strong>
          <p>{copyText}</p>
          <button type="button" onClick={copySummary}><Copy size={16} aria-hidden="true" /> 요약 복사하기</button>
          {copyNotice && <p role="status">{copyNotice}</p>}
        </div>
      </>}
      <div className={styles.actions}>
        <button type="button" onClick={onBack}><ArrowLeft size={17} aria-hidden="true" /> 결과로 돌아가기</button>
        {availability === 'unavailable' && <button type="button" className={styles.tryAgain}
          onClick={() => { setCopyNotice(''); setAvailability('checking'); }}>다시 연결하기</button>}
      </div>
    </section>
  );

  if (receipt) return (
    <section className={styles.contact} data-analytics-survey data-analytics-step="contact" data-analytics-completed="true">
      <CheckCircle2 aria-hidden="true" size={32} color="var(--ember)" />
      <h2 ref={title} tabIndex={-1}>상담 신청이 접수됐어요.</h2>
      <p role="status">접수번호 {receipt}</p>
      <p>담당자가 남겨주신 연락처로 연락드릴게요.</p>
      <div className={styles.actions}><button type="button" onClick={onBack}>설문 결과로 돌아가기</button></div>
    </section>
  );

  return (
    <form className={styles.contact} onSubmit={submit} method="post" data-analytics-survey data-analytics-step="contact">
      <h2 ref={title} tabIndex={-1}>함께 이야기해 볼까요?</h2>
      <p>상담을 원하시면 연락받을 정보를 남겨주세요.</p>
      <fieldset disabled={busy} className={styles.fields}>
        {fields.map(([key, label, auto, placeholder]) => (
          <label key={key}>{label}
            <input type={key === 'phone' ? 'tel' : 'text'} required autoComplete={auto}
              placeholder={placeholder} maxLength={key === 'phone' ? 25 : 100}
              value={contact[key]} onChange={e => {
                setContact({ ...contact, [key]: e.target.value });
                setError('');
              }} />
          </label>
        ))}
      </fieldset>
      <fieldset disabled={busy} className={styles.agreements}>
        <label><input type="checkbox" checked={consent} required onChange={e => setConsent(e.target.checked)} />
          개인정보 수집·이용 동의 (필수)</label>
        <p>상호명, 이름·직급, 연락처는 상담 접수와 연락에만 사용해요. 동의하지 않으면 신청할 수 없어요.</p>
        <p>신청 정보는 Supabase(일본 도쿄)에 저장하며 상담 목적을 달성하면 담당자가 삭제해요. 마케팅에 사용하지 않아요.{' '}
          <Link href="/privacy/2026-11-23/#consultation" target="_blank" rel="noopener noreferrer"><u>처리 안내 보기 (새 창)</u></Link></p>
        <label><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} />
          설문 요약을 상담 담당자에게 공유 (선택)</label>
        <p>{sharedText}</p>
        <p>선택하면 위 내용만 상담 준비용으로 함께 보내요. 계산에 입력한 금액과 주문 수는 제외해요. 공유하지 않아도 신청할 수 있어요.</p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {uncertain && <>
        <p role="alert">접수 여부를 확인하지 못했어요. 중복 신청을 피하려면 접수 여부를 먼저 확인해 주세요.</p>
        <label className={styles.retry}><input type="checkbox" checked={retry} onChange={e => setRetry(e.target.checked)} />
          미접수를 확인했고 다시 신청합니다.</label>
      </>}
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={onBack}><ArrowLeft size={17} aria-hidden="true" /> 결과로 돌아가기</button>
        <button type="submit" disabled={busy || (uncertain && !retry)}>{busy ? '접수 중…' : '상담 신청하기'}</button>
      </div>
    </form>
  );
}
