'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {loadedAdvertiserRequest, parseAdvertiserRequest, type AdvertiserRequest, type AdvertiserRequestInput} from '@/lib/advertiser-request';

type Identity = {actorId: string; sessionId: string; scopeId: string};
type SaveRequest = (request: Identity & {expectedRevision: number; operationId: string; preferences: AdvertiserRequest}) => Promise<{status: 'saved'; revision: number} | {status: 'conflict' | 'unavailable'}>;
type View = {status: 'loading' | 'unavailable'} | ({status: 'ready'; loadId: string; revision: number; preferences: unknown | null} & Identity);
type Props = Identity & {enabled?: boolean; advertiserName: string; view: View; save?: SaveRequest};
const labels = ['월', '화', '수', '목', '금', '토', '일'];
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const empty = (): AdvertiserRequestInput => ({days: [], start: '09:00', end: '18:00', minBid: '', maxBid: '', dailyBudget: '', notes: ''});

/** Host must separately authorize the actor/scope and atomically validate writes. */
export function AdvertiserRequestPanel({enabled = false, ...props}: Props) {
  if (!enabled || !uuid(props.scopeId) || !uuid(props.actorId) || !uuid(props.sessionId) || typeof props.advertiserName !== 'string' || !props.advertiserName.trim()) return null;
  if (!props.view || props.view.status === 'loading') return <p role="status">요청사항을 불러오는 중입니다.</p>;
  const view = props.view;
  if (view.status !== 'ready' || !uuid(view.loadId) || !Number.isSafeInteger(view.revision) || view.revision < 0 || view.scopeId !== props.scopeId || view.actorId !== props.actorId || view.sessionId !== props.sessionId) return <p role="status">요청사항을 확인하지 못했습니다. 다시 불러와 주세요.</p>;
  const initial = view.preferences === null ? empty() : loadedAdvertiserRequest(view.preferences);
  if (!initial) return <p role="status">요청사항을 확인하지 못했습니다. 다시 불러와 주세요.</p>;
  // New verified load, actor/session, scope or revision always discards old editor state.
  return <Editor key={`${view.actorId}:${view.sessionId}:${view.scopeId}:${view.revision}:${view.loadId}`} actorId={props.actorId} sessionId={props.sessionId} scopeId={props.scopeId} advertiserName={props.advertiserName} revision={view.revision} initial={initial} existed={view.preferences !== null} save={props.save}/>;
}

function Editor({actorId, sessionId, scopeId, advertiserName, revision, save, initial, existed}: Identity & {advertiserName: string; revision: number; initial: AdvertiserRequestInput; existed: boolean; save?: SaveRequest}) {
  const [input, setInput] = useState<AdvertiserRequestInput>(initial);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false), active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const edit = (field: keyof Omit<AdvertiserRequestInput, 'days'>, value: string) => setInput(current => ({...current, [field]: value}));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || needsReload || !save) return;
    const preferences = parseAdvertiserRequest(input);
    if (!preferences) { setMessage('요일·시간과 금액을 확인해 주세요.'); return; }
    if (!globalThis.crypto?.randomUUID) { setMessage('저장 요청을 준비하지 못했습니다.'); return; }
    const operationId = globalThis.crypto.randomUUID();
    inFlight.current = true; setBusy(true); setMessage('');
    try {
      const result = await save({actorId, sessionId, scopeId, expectedRevision: revision, operationId, preferences});
      if (!active.current) return;
      setNeedsReload(true);
      if (result?.status === 'saved' && Number.isSafeInteger(result.revision) && result.revision > revision) setMessage('요청사항을 저장했습니다. 최신 내용을 다시 불러와 주세요.');
      else if (result?.status === 'conflict') setMessage('다른 변경사항이 있습니다. 최신 내용을 다시 불러와 주세요.');
      else setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.');
    } catch { if (active.current) { setNeedsReload(true); setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.'); } }
    finally { if (active.current) { inFlight.current = false; setBusy(false); } }
  }
  return <section aria-label="광고주 요청사항">
    <h2>광고주 요청사항</h2><p>{advertiserName}</p><p>{existed ? '저장된 요청사항' : '저장된 요청사항 없음'}</p><p>{JSON.stringify(input) === JSON.stringify(initial) ? '변경사항 없음' : '변경사항 있음'}</p>
    <p>광고주가 전달한 조건을 기록합니다. 이 내용만으로 자동입찰이 설정되거나 시작되지는 않습니다.</p>
    {!save && <p>요청사항 저장소가 아직 연결되지 않았습니다.</p>}
    <form onSubmit={submit}>
      <fieldset disabled={busy || needsReload || !save}><legend>운영 요일</legend>{labels.map((label, day) => <label key={label}><input type="checkbox" checked={input.days.includes(day)} onChange={event => { const checked = event.target.checked; setInput(current => ({...current, days: checked ? [...current.days, day] : current.days.filter(value => value !== day)})); }}/>{label}</label>)}</fieldset>
      <label>시작 시간<input type="time" value={input.start} disabled={busy || needsReload || !save} onChange={event => edit('start', event.target.value)}/></label>
      <label>종료 시간<input type="text" inputMode="numeric" placeholder="18:00 또는 24:00" value={input.end} disabled={busy || needsReload || !save} onChange={event => edit('end', event.target.value)}/></label>
      <label>요청 최소 입찰가 (원)<input type="number" min="0" max="1000000000" step="1" value={input.minBid} disabled={busy || needsReload || !save} onChange={event => edit('minBid', event.target.value)}/></label>
      <label>요청 최대 입찰가 (원)<input type="number" min="0" max="1000000000" step="1" value={input.maxBid} disabled={busy || needsReload || !save} onChange={event => edit('maxBid', event.target.value)}/></label>
      <label>요청 일일 광고비 예산 (원)<input type="number" min="0" max="1000000000" step="1" value={input.dailyBudget} disabled={busy || needsReload || !save} onChange={event => edit('dailyBudget', event.target.value)}/></label>
      <p>입찰가는 클릭당 금액이며 일일 광고비 예산과 별개입니다. 확인되지 않은 금액은 비워 두세요.</p>
      <label>추가 요청사항<textarea maxLength={1000} value={input.notes} disabled={busy || needsReload || !save} onChange={event => edit('notes', event.target.value)}/></label>
      <button type="submit" disabled={busy || needsReload || !save}>{busy ? '저장 중…' : '요청사항 저장'}</button>
    </form><p role="status">{message}</p>
  </section>;
}
