'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  formatRange, mobileShare, rowVolume, validateEndpoint, validateKeywordResponse, type KeywordRow,
} from '@/lib/naver-keywords';
import styles from './quick-survey-keyword.module.css';

// Never derive a query from a store URL or send the entire survey as a search.
function singleTerm(value: string) {
  const term = value.normalize('NFKC').replace(/\s+/g, '');
  if (!/^[가-힣a-z0-9-]{1,50}$/i.test(term) || !/[가-힣a-z]/i.test(term)) return '';
  if (/^(?:www|https?)/i.test(term) || /\d{7}/.test(term.replaceAll('-', ''))) return '';
  return term;
}

type Result = { row: KeywordRow; fetchedAt: string };

function Demand({ row, fetchedAt }: Result) {
  const total = rowVolume(row, 'all');
  const share = mobileShare(row);
  const competition = ['높음', '중간', '낮음'].includes(row.competition) ? row.competition : '미확인';
  return (
    <>
      <strong>‘{row.keyword}’ 검색 수요</strong>
      <dl className={styles.metrics}>
        <div><dt>최근 30일 검색량</dt><dd>{total ? formatRange(total) + '회' : '미확인'}</dd></div>
        <div><dt>모바일 검색 비중</dt><dd>{share === null ? '미확인' : share.toFixed(1) + '%'}</dd></div>
        <div><dt>PC 광고 경쟁도</dt><dd>{competition}</dd></div>
      </dl>
      <small>네이버 검색광고 키워드 도구 · {new Date(fetchedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })} 조회</small>
      <small>검색량은 PC와 모바일 검색 횟수의 합계예요. 실제 주문 수와는 다릅니다.</small>
    </>
  );
}

export function QuickSurveyKeyword({ item }: { item: string }) {
  const [draft, setDraft] = useState(() => singleTerm(item) ? item.trim() : '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const active = useRef<AbortController | null>(null);
  const hint = useId();
  const endpoint = process.env.NEXT_PUBLIC_KEYWORD_API_URL;

  useEffect(() => () => active.current?.abort(), []);

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!endpoint || active.current) return;
    const params = new URLSearchParams(window.location.search);
    if (['kits_editor', 'kits_preview', 'kits_preview_session', 'kits_live_editor'].some(key => params.has(key))) {
      setNotice('편집 미리보기에서는 검색량을 조회하지 않아요.');
      return;
    }
    const term = singleTerm(draft);
    if (!term) {
      setNotice('주소와 연락처를 제외하고, 한글·영문·숫자·붙임표로 검색어 하나를 입력해 주세요.');
      return;
    }
    setResult(null);
    setNotice('');
    setBusy(true);
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const url = new URL(validateEndpoint(endpoint));
      url.searchParams.set('keywords', term);
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
      if (!response.ok) throw new Error();
      const data = validateKeywordResponse(await response.json());
      controller.signal.throwIfAborted();
      const matches = (value: string) => singleTerm(value).toLowerCase() === term.toLowerCase();
      if (data.queriedKeywords.length !== 1 || !matches(data.queriedKeywords[0])) throw new Error();
      const row = data.keywords.find(entry => matches(entry.keyword));
      if (row) setResult({ row, fetchedAt: data.fetchedAt });
      else setNotice('일치하는 검색어의 자료가 없어요. 다른 검색어로 조회해 보세요.');
    } catch {
      setNotice('검색 수요를 확인하지 못했어요. 잠시 후 다시 조회해 주세요.');
    } finally {
      clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  }

  return (
    <details className={styles.lookup}>
      <summary>대표 상품의 검색 수요 보기 <ChevronDown size={18} aria-hidden="true" /></summary>
      {endpoint ? (
        <form onSubmit={lookup}>
          <small id={hint}>조회할 때 입력창의 검색어만 전송해요. 주소나 연락처는 입력하지 마세요.</small>
          <div className={styles.controls}>
            <input type="text" aria-label="대표 검색어" aria-describedby={hint} autoComplete="off"
              placeholder="대표 검색어 한 개" value={draft} readOnly={busy} required
              onChange={event => { setDraft(event.target.value); setNotice(''); setResult(null); }} />
            <button type="submit" disabled={busy}>{busy ? '조회 중…' : '네이버 검색량 조회'}</button>
          </div>
          <div role="status" aria-busy={busy}>
            {notice && <small>{notice}</small>}
            {result && <Demand {...result} />}
          </div>
        </form>
      ) : <small>현재 검색 수요 조회를 이용할 수 없어요.</small>}
    </details>
  );
}
