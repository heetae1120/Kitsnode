/**
 * PLAYER diagnosis snapshot. Saved together with STARTER records in the existing
 * "내 진단서" storage, as a DiagnosisDocument with a `player` field.
 *
 * The snapshot keeps the inputs, answers and the calculated results at the time of saving,
 * so later changes to search data or formulas never change a saved report.
 */
import type { DiagnosisDocument } from '../diagnosis-document';
import { PLAYER_LOGIC_VERSION, adAnalysis, growthGap, growthTarget, profitability, won, pct, count, ceilCount, type AdInput, type AdResult, type BusinessInput, type GoalInput, type GrowthGap, type GrowthTarget, type Profitability } from './analysis';
import { SURVEY_VERSION, SCALE, cleanAnswers, operatingStyle, styleLine, styleSummary, leanText, PART_ORDER, SURVEY_PARTS, type OperatingStyle, type SurveyAnswers, type SurveyPeriod, type PartStyle } from './survey';
import { findings, priorities, styleQuestions, cleanObservations, INSIGHT_RULES_VERSION, type Finding, type MarketEvidence, type Observations, type StyleQuestion } from './insights';
import { stageStrategies, scaleLabel, STRATEGY_VERSION, type BusinessScale, type StageStrategy } from './strategies';
import { cleanPlan, ownerLabel, type ActionPlan } from './plan';
import { DISCOVERY_VERSION, finalDiscovery, type DiscoverySnapshot } from './discovery';

export type PlayerDraft = {
  /**
   * Operating-style answers. v2: 'a2' … 'na'. Records saved with survey v1 keep their 'a' | 'b' | 'unsure'
   * answers. Since step 1 became 사업 이해 (BUSINESS DISCOVERY) new records keep this empty: the style
   * test is the separate BUSINESS STYLE service and is never required here.
   */
  answers: SurveyAnswers;
  goal: GoalInput;
  business: BusinessInput;
  ad: AdInput;
  market: MarketEvidence | null;
  /** Added with survey v2; absent in older records. */
  surveyPeriod?: SurveyPeriod;
  scale?: BusinessScale;
  observations?: Observations;
  plan?: ActionPlan | null;
  /** Step 1 · 사업 이해 answers, kept apart from `answers`. Absent in records saved before it. */
  discovery?: DiscoverySnapshot;
};

/** Stored per-area style: percentages plus the reading shown at the time. */
export type StoredStyle = PartStyle & { line: string };

export type PlayerSnapshot = PlayerDraft & {
  /** Calculation formulas (unchanged by survey v2). */
  logic: typeof PLAYER_LOGIC_VERSION;
  surveyVersion: string;
  /** Cross-analysis rules version; absent in records saved before v2. */
  rules?: string;
  strategyVersion?: string;
  results: {
    goal: GrowthTarget;
    profit: Profitability;
    gap: GrowthGap;
    ad: AdResult;
    findings: Finding[];
    priorities: Finding[];
    /** v2 records with operating-style answers only. */
    style?: Record<string, StoredStyle>;
    strategies?: StageStrategy[];
    questions?: StyleQuestion[];
  };
};

export type PlayerAnalysis = PlayerSnapshot['results'];

export function storedStyle(style: OperatingStyle): Record<string, StoredStyle> {
  return Object.fromEntries(PART_ORDER.map(p => [p, { ...style[p], line: styleLine(style[p]) }]));
}

const hasAnswers = (answers: SurveyAnswers | undefined) => !!answers && Object.keys(answers).length > 0;

export function analyse(d: PlayerDraft): PlayerAnalysis | null {
  const goal = growthTarget(d.goal), profit = profitability(d.business);
  if (!goal || !profit) return null;
  const gap = growthGap(goal, profit, d.business);
  const ad = adAnalysis(d.ad, profit.contributionRate);
  const style = operatingStyle(d.answers);
  const list = findings({ answers: d.answers, goal, business: d.business, profit, gap, ad, market: d.market, observations: d.observations });
  // Without any style answer there is no style to show: nothing is filled in as 50:50.
  return { goal, profit, gap, ad, findings: list, priorities: priorities(list), ...(hasAnswers(d.answers) ? { style: storedStyle(style) } : {}), strategies: stageStrategies(d.scale?.stage, style), questions: styleQuestions(style, list) };
}

export function snapshot(d: PlayerDraft): PlayerSnapshot | null {
  const results = analyse(d);
  const { discovery, ...rest } = d;
  return results && {
    ...rest, ...(discovery ? { discovery: { version: DISCOVERY_VERSION, answers: finalDiscovery(discovery.answers) } } : {}),
    answers: cleanAnswers(d.answers), surveyPeriod: d.surveyPeriod ?? 'recent-3m',
    observations: cleanObservations(d.observations), plan: cleanPlan(d.plan),
    logic: PLAYER_LOGIC_VERSION, surveyVersion: SURVEY_VERSION, rules: INSIGHT_RULES_VERSION, strategyVersion: STRATEGY_VERSION, results,
  };
}

/** True for records saved with the current survey (v2 percentages are available). */
export const hasStyle = (s: PlayerSnapshot) => s.surveyVersion === SURVEY_VERSION && !!s.results.style;
/** True for records whose step 1 was 사업 이해. */
export const hasDiscovery = (s: PlayerSnapshot) => !!s.discovery && !!s.discovery.answers && typeof s.discovery.answers === 'object';

/** Map to the common fields used by the shared library, list and validation. */
export function playerDocument(s: PlayerSnapshot): Omit<DiagnosisDocument, 'version' | 'id' | 'createdAt'> {
  const { goal, profit, ad, priorities: top } = s.results;
  return {
    name: s.goal.business.trim().slice(0, 100),
    months: goal.months,
    quantity: profit.units === null ? 0 : Math.round(profit.units),
    sales: profit.sales,
    costs: profit.knownCosts,
    profit: profit.profit,
    margin: profit.profitRate ?? 0,
    marketing: s.business.adSpend ?? 0,
    breakEven: ad.breakEvenRoas,
    priority: top[0]?.title ?? '확인된 우선 점검 사항 없음',
    action: top[0]?.check ?? '현재 입력 기준으로 손실이나 부족 항목이 확인되지 않았습니다.',
    examples: false,
    player: s,
  };
}

export function isPlayerSnapshot(v: unknown): v is PlayerSnapshot {
  if (!v || typeof v !== 'object') return false;
  const s = v as PlayerSnapshot;
  return s.logic === PLAYER_LOGIC_VERSION && typeof s.surveyVersion === 'string' && !!s.goal && !!s.business && !!s.ad && !!s.results?.goal && !!s.results?.profit;
}

const cut = (v: string, n = 500) => (v.length > n ? v.slice(0, n - 1) + '…' : v);
/** Plain text, at most 500 characters, for the consultation request (only sent with consent). */
export function consultationSummary(s: PlayerSnapshot): string {
  const { goal, profit, ad, priorities: top } = s.results;
  return cut([
    `PLAYER · ${s.goal.business}`,
    s.goal.category && `분야 ${s.goal.category}`,
    s.scale?.stage ? `사업 규모 ${scaleLabel(s.scale)}` : '',
    `연매출 ${won(goal.current)} → 목표 ${won(goal.target)} (${goal.months}개월)`,
    `월매출 ${won(profit.sales)} · 입력 비용 기준 이익 ${won(profit.profit)}${profit.profitRate === null ? '' : ` (${pct(profit.profitRate)})`}`,
    ad.status === 'running' ? `광고비 ${ad.spend === null ? '미확인' : won(ad.spend)} · ROAS ${ad.roas === null ? '미확인' : pct(ad.roas)}${ad.contribution === null ? '' : ` · 광고 공헌이익 ${won(ad.contribution)}`}` : ad.status === 'none' ? '광고 미운영' : '광고 분석 미진행',
    top.length ? '점검: ' + top.map(f => f.title).join(' / ') : '',
  ].filter(Boolean).join(' · '));
}

/** Extra consultation fields (each ≤ 500 characters), sent only with the same consent. */
export function consultationDetails(s: PlayerSnapshot): { stage?: string; pains?: string } {
  const style = hasStyle(s) ? PART_ORDER.map(p => styleSummary(s.results.style![p])).join(' / ') : '';
  const plan = s.plan;
  return {
    ...(style ? { stage: cut(`[PLAYER 운영 스타일·최근 3개월] ${style}`) } : {}),
    ...(plan ? { pains: cut(`[PLAYER 90일 실행 계획] 핵심 문제: ${plan.problem} · 첫 행동: ${plan.firstAction || '미작성'} · 책임자: ${ownerLabel(plan)} · 지표: ${plan.metric || '미정'} ${plan.current || '미확인'} → ${plan.target || '미정'}`) } : {}),
  };
}

/** Rediagnosis hand-off: open /tools/player/ with the saved inputs. Never overwrites the old record. */
export const PLAYER_TRANSFER_KEY = 'player-transfer';
export function playerHandoff(record: DiagnosisDocument, resume = false) {
  if (!record.player) throw Error('PLAYER 진단서가 아닙니다.');
  sessionStorage.setItem(PLAYER_TRANSFER_KEY, JSON.stringify({ record, resume, at: Date.now() }));
}
export function takePlayerHandoff(): { record: DiagnosisDocument; resume: boolean } | null {
  try {
    const raw = sessionStorage.getItem(PLAYER_TRANSFER_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PLAYER_TRANSFER_KEY);
    const item = JSON.parse(raw);
    if (!item || Date.now() - item.at > 1800000 || !isPlayerSnapshot(item.record?.player)) return null;
    return { record: item.record, resume: !!item.resume };
  } catch { return null; }
}

/** Compare two saved PLAYER reports of the same business and calculation version. */
export function compareReports(newer: PlayerSnapshot, older: PlayerSnapshot) {
  if (newer.logic !== older.logic || newer.goal.business.trim() !== older.goal.business.trim()) return null;
  const a = newer.results, b = older.results;
  const row = (label: string, now: number | null, before: number | null, unit: 'won' | 'pct') => ({
    label, now, before, delta: now !== null && before !== null ? now - before : null, unit,
  });
  // Style percentages are compared only within the same survey version and definitions.
  const sameSurvey = newer.surveyVersion === older.surveyVersion;
  const styles = sameSurvey && hasStyle(newer) && hasStyle(older)
    ? PART_ORDER.map(p => ({ part: p, label: SURVEY_PARTS[p].label, pole: SURVEY_PARTS[p].a, now: a.style![p].a, before: b.style![p].a }))
    : null;
  const changed = sameSurvey && hasAnswers(newer.answers) && hasAnswers(older.answers)
    ? Object.keys(newer.answers).filter(k => older.answers[k] !== undefined && newer.answers[k] !== older.answers[k]).length
    : null;
  const plan = older.plan ? {
    problem: older.plan.problem, metric: older.plan.metric, before: older.plan.current, target: older.plan.target,
    // The newer record's current value counts as the result only when it tracks the same metric.
    now: newer.plan && newer.plan.metric.trim() && newer.plan.metric.trim() === older.plan.metric.trim() ? newer.plan.current : '',
  } : null;
  return {
    rows: [
      row('월평균 매출', a.profit.sales, b.profit.sales, 'won'),
      row('입력 비용 기준 이익률', a.profit.profitRate, b.profit.profitRate, 'pct'),
      row('월평균 광고비', newer.business.adSpend, older.business.adSpend, 'won'),
      row('ROAS', a.ad.roas, b.ad.roas, 'pct'),
      row('목표 대비 현재 연매출', a.goal.currentShareOfTarget, b.goal.currentShareOfTarget, 'pct'),
    ],
    sameSurvey,
    styles,
    changedAnswers: changed,
    plan,
  };
}

export const answerText = (v: string) => SCALE.find(x => x.value === v)?.label ?? v;
export { leanText };
export { count, ceilCount };
