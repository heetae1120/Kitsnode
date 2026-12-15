'use client';
import {useState} from 'react';
import {entryEndpoint, lookupSample, observation, type Sample} from '@/lib/starter-entry';

const context = {source: '', category: '', device: 'pc', sort: '', method: '', observedAt: '', days: 30};
const product = {
  id: '',
  family: '',
  spec: '',
  title: '',
  brand: '',
  kind: 'standard',
  rank: null,
  priceType: 'sale',
  price: null,
};
const template = {
  ...context,
  reference: '',
  version: '',
  keyword: '',
  aliases: [],
  family: '',
  spec: '',
  expiresAt: '',
  searches: null,
  results: null,
  registered: false,
  reviewMethod: 'net',
  session: '',
  checkedPages: [],
  products: [
    {
      ...product,
      channel: 'organic',
      url: '',
      reviews: null,
      unit: '',
      stable: false,
      history: [{id: '', source: '', device: 'pc', unit: '', at: '', reviews: null, stable: false}],
      created: {id: '', unit: '', complete: false, from: '', to: '', timestamps: []},
    },
  ],
  ads: [{...product, channel: 'naver-shopping-ad', page: null, session: '', verified: false}],
  peers: [
    {
      ...context,
      reference: '',
      keyword: '',
      searches: null,
      results: null,
      products: null,
      identified: null,
      brands: null,
      reviewDays: 7,
      reviewN: null,
      reviewMethod: 'net',
      reviewMedian: null,
    },
  ],
};
type Validation = {
  digest: string;
  summary: Sample;
  preview: {
    organic: number;
    ads: number;
    peers: number;
    reviews: number;
    pages: boolean;
    excluded: Record<string, number>;
  };
};
function download(value: unknown, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], {type: 'application/json'}));
  link.download = name + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function MarketAdmin({token}: {token: string}) {
  const [data, setData] = useState<unknown>();
  const [check, setCheck] = useState<Validation>();
  const [saved, setSaved] = useState<{id: string; choice: string}>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '서버 연결을 확인하세요.');
    } finally {
      setBusy(false);
    }
  }
  async function request(action: 'preview' | 'approve' | 'original', body?: unknown) {
    const url = entryEndpoint();
    if (action === 'original') url.searchParams.set('original', saved!.id);
    const response = await fetch(url, {
      method: action === 'original' ? 'GET' : 'POST',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      cache: 'no-store',
      credentials: 'omit',
      body: action === 'original' ? undefined : JSON.stringify({action, data: body, digest: check?.digest}),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '권한과 파일을 확인하세요.');
    return result;
  }
  async function refresh(choice: string) {
    const s = check!.summary;
    const next = await lookupSample(s.keyword, s.device, choice, AbortSignal.timeout(12000));
    setMessage(
      next.sample
        ? '현재 고객 조회 결과 · ' + observation(next.sample) + ' · 버전 ' + next.sample.sample
        : '대표어와 제품 규격을 다시 확인하세요.',
    );
  }
  const p = check?.preview;
  return (
    <details style={{marginBlock: 24, padding: 16, border: '1px solid #b4c5db', borderRadius: 16}}>
      <summary style={{cursor: 'pointer', fontWeight: 700}}>STARTER 시장 자료 검수</summary>
      <p>
        시장 분석, 고객 표시, 저장, PDF 사용이 허가된 자료만 등록하세요. 한 파일에는 같은 출처와 관측 조건의 한
        규격만 담습니다.
      </p>
      <button type="button" className="hc-secondary" onClick={() => download(template, 'starter-market')}>
        JSON 서식 다운로드
      </button>
      <label style={{display: 'block', marginBlock: 14}}>
        자료 불러오기{' '}
        <input
          disabled={busy}
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setData(undefined);
            setCheck(undefined);
            setSaved(undefined);
            void run(async () => {
              if (file.size > 1900000) throw Error('1.9MB 이내의 JSON을 선택하세요.');
              const raw = JSON.parse(await file.text());
              setCheck(await request('preview', raw));
              setData(raw);
            });
          }}
        />
      </label>
      {check && p && (
        <>
          <p>
            {check.summary.keyword} · {observation(check.summary)} · {check.summary.sample}
          </p>
          <p>
            유효 상품 {p.organic}개 · 광고 {p.ads}개 ({p.pages ? '두 페이지 확인' : '페이지 확인 필요'}) · 비교어{' '}
            {p.peers}개 · 7일 이력 {p.reviews}개
          </p>
          <p>제외 {Object.values(p.excluded).reduce((a, b) => a + b, 0)}건</p>
          {Object.entries(p.excluded).map(([key, n]) => (
            <p key={key}>
              {key} · {n}건
            </p>
          ))}
          {check.summary.rivals.map((r) => (
            <p key={r.brand}>
              {r.brand} · {r.title} · {r.price.toLocaleString()}원
            </p>
          ))}
          {!saved ? (
            <button
              className="hc-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const info = await request('approve', data);
                  setSaved(info);
                  await refresh(info.choice);
                })
              }
            >
              검수 완료 및 승인 저장
            </button>
          ) : (
            <>
              <p>승인 저장 완료 · {saved.id}</p>
              <button
                className="hc-secondary"
                disabled={busy}
                onClick={() => void run(() => refresh(saved.choice))}
              >
                대표어 재조회
              </button>
              <button
                className="hc-secondary"
                disabled={busy}
                onClick={() => void run(async () => download(await request('original'), saved.id))}
              >
                승인 원본 다운로드
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{busy ? '검사 중…' : message}</p>
    </details>
  );
}
