/**
 * BUSINESS STYLE (/tools/style/) — the operating-style test that used to be PLAYER step 1, now a
 * separate, optional service. Questions and the calculation are the unchanged survey v2
 * (src/lib/player/survey.ts); only where the answers are kept is new.
 *
 * Saved results live in the member's private account metadata under their own key, apart from
 * the STARTER/PLAYER reports (`kitsnode_diagnoses`), so neither can overwrite the other and a
 * style result never takes one of the three report slots. Each record keeps the answers and the
 * percentages calculated when it was saved; a saved result is never recalculated.
 */
import { SURVEY_VERSION, SURVEY_PARTS, PART_ORDER, SURVEY_PERIODS, cleanAnswers, operatingStyle, surveyComplete, STYLE_LINES, NEED_MORE_ANSWERS, type Pole, type SurveyAnswers, type SurveyPart, type SurveyPeriod, type PartStyle } from './player/survey';

export const STYLE_METADATA_KEY = 'kitsnode_business_styles';
export const MAX_STYLE_RECORDS = 3;

export type StylePartResult = { a: number | null; b: number | null; valid: number; na: number; lean: Pole | 'balanced' | null };
export type StyleRecord = {
  version: 1;
  id: string;
  createdAt: string;
  savedAt?: string;
  surveyVersion: string;
  period: SurveyPeriod;
  answers: SurveyAnswers;
  results: Record<SurveyPart, StylePartResult>;
};

export function styleRecord(answers: SurveyAnswers, period: SurveyPeriod, now = new Date(), id: string = crypto.randomUUID()): StyleRecord | null {
  const clean = cleanAnswers(answers);
  if (!surveyComplete(clean)) return null;
  const style = operatingStyle(clean);
  const results = Object.fromEntries(PART_ORDER.map(p => {
    const s = style[p];
    return [p, { a: s.a, b: s.b, valid: s.valid, na: s.na, lean: s.lean }];
  })) as Record<SurveyPart, StylePartResult>;
  return { version: 1, id, createdAt: now.toISOString(), surveyVersion: SURVEY_VERSION, period, answers: clean, results };
}

const num = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100);
const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5;
const LEANS = new Set(['a', 'b', 'balanced', null]);
function validPart(v: unknown): v is StylePartResult {
  if (!v || typeof v !== 'object') return false;
  const p = v as StylePartResult;
  return num(p.a) && num(p.b) && count(p.valid) && count(p.na) && LEANS.has(p.lean as string | null);
}
/** Valid records only, newest first, at most three. Anything else in the metadata is ignored. */
export function readStyleRecords(raw: unknown): StyleRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is StyleRecord => !!r && typeof r === 'object' && r.version === 1 && typeof r.id === 'string' && typeof r.createdAt === 'string' && Number.isFinite(Date.parse(r.createdAt))
    && typeof r.surveyVersion === 'string' && (r.period === 'recent-3m' || r.period === 'since-start') && !!r.answers && typeof r.answers === 'object'
    && !!r.results && typeof r.results === 'object' && PART_ORDER.every(p => validPart((r.results as Record<string, unknown>)[p])))
    .sort((a, b) => (b.savedAt ?? b.createdAt).localeCompare(a.savedAt ?? a.createdAt))
    .slice(0, MAX_STYLE_RECORDS);
}

/** Rows for the shared StyleBars, built from the stored percentages (never recalculated). */
export function storedBars(r: StyleRecord): Record<string, PartStyle & { line: string }> {
  return Object.fromEntries(PART_ORDER.map(part => {
    const s = r.results[part];
    const line = s.lean === null ? NEED_MORE_ANSWERS : STYLE_LINES[part][s.lean];
    return [part, { part, total: 5, answered: s.valid + s.na, na: s.na, valid: s.valid, sum: 0, ready: s.a !== null, a: s.a, b: s.b, lean: s.lean, scores: [], line }];
  }));
}

/** e.g. "계획 중심", "균형", or "응답 부족" for one area. */
export function leanName(part: SurveyPart, s: { lean: Pole | 'balanced' | null }) {
  return s.lean === null ? '응답 부족' : s.lean === 'balanced' ? '균형' : SURVEY_PARTS[part][s.lean];
}
export const periodLabel = (p: SurveyPeriod) => SURVEY_PERIODS[p];

/** Login hand-off: the finished answers wait in this tab while the visitor signs in to save them. */
const TRANSFER_KEY = 'style-transfer';
export function styleHandoff(answers: SurveyAnswers, period: SurveyPeriod) {
  sessionStorage.setItem(TRANSFER_KEY, JSON.stringify({ answers, period, at: Date.now() }));
}
export function takeStyleHandoff(): { answers: SurveyAnswers; period: SurveyPeriod } | null {
  try {
    const raw = sessionStorage.getItem(TRANSFER_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(TRANSFER_KEY);
    const item = JSON.parse(raw);
    if (!item || Date.now() - item.at > 1800000) return null;
    const answers = cleanAnswers(item.answers);
    if (!surveyComplete(answers)) return null;
    return { answers, period: item.period === 'since-start' ? 'since-start' : 'recent-3m' };
  } catch { return null; }
}

type AuthClient = {
  auth: {
    getUser(): Promise<{ data: { user: { id: string; user_metadata: Record<string, unknown> } | null }; error: unknown }>;
    getSession(): Promise<{ data: { session: { user: { id: string } } | null } }>;
    updateUser(attrs: { data: Record<string, unknown> }): Promise<{ data: { user: { id: string; user_metadata: Record<string, unknown> } | null }; error: { message: string } | null }>;
  };
};

/**
 * Read the latest saved results, apply `change`, write them back under the style key only.
 * The same checks as the report library: same account before and after, and the written value
 * read back. Other metadata (reports, profile) is not touched.
 */
export async function updateStyleRecords(client: AuthClient, owner: string, change: (latest: StyleRecord[]) => StyleRecord[]) {
  const write = async () => {
    const { data, error } = await client.auth.getUser();
    if (error || data.user?.id !== owner) throw Error('로그인 계정을 확인해 주세요.');
    const raw = data.user.user_metadata[STYLE_METADATA_KEY];
    const latest = readStyleRecords(raw);
    if (Array.isArray(raw) && raw.length && !latest.length) throw Error('기존 기록을 읽지 못해 저장을 중단했습니다.');
    const next = change(latest);
    const session = await client.auth.getSession();
    if (session.data.session?.user.id !== owner) throw Error('로그인 계정이 변경되었습니다.');
    const result = await client.auth.updateUser({ data: { [STYLE_METADATA_KEY]: next } });
    if (result.error || result.data.user?.id !== owner || JSON.stringify(result.data.user.user_metadata[STYLE_METADATA_KEY]) !== JSON.stringify(next)) throw Error(result.error?.message ?? '저장 결과를 확인하지 못했습니다. 다시 시도해 주세요.');
  };
  if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request('kitsnode-styles-' + owner, write); else await write();
}

/** Add one result (newest first). Refused when it is already saved or three are kept. */
export function addStyleRecord(latest: StyleRecord[], record: StyleRecord, now = new Date()): StyleRecord[] {
  if (latest.some(r => r.id === record.id)) throw Error('이미 저장한 결과입니다.');
  if (latest.length >= MAX_STYLE_RECORDS) throw Error(`최대 ${MAX_STYLE_RECORDS}개까지 저장할 수 있어요. 저장한 결과를 삭제한 뒤 다시 시도하세요.`);
  return [{ ...record, savedAt: now.toISOString() }, ...latest];
}
