/**
 * PLAYER diagnosis snapshot. Saved together with STARTER records in the existing
 * "내 진단서" storage, as a DiagnosisDocument with a `player` field.
 *
 * The snapshot keeps the inputs, answers and the calculated results at the time of saving,
 * so later changes to search data or formulas never change a saved report.
 */
import type { DiagnosisDocument } from '../diagnosis-document';
import { PLAYER_LOGIC_VERSION, adAnalysis, growthGap, growthTarget, profitability, won, pct, count, ceilCount, type AdInput, type AdResult, type BusinessInput, type GoalInput, type GrowthGap, type GrowthTarget, type Profitability } from './analysis';
import { SURVEY_VERSION, cleanAnswers, type SurveyAnswers } from './survey';
import { findings, priorities, type Finding, type MarketEvidence } from './insights';

export type PlayerDraft = {
  answers: SurveyAnswers;
  goal: GoalInput;
  business: BusinessInput;
  ad: AdInput;
  market: MarketEvidence | null;
};

export type PlayerSnapshot = PlayerDraft & {
  logic: typeof PLAYER_LOGIC_VERSION;
  surveyVersion: string;
  results: {
    goal: GrowthTarget;
    profit: Profitability;
    gap: GrowthGap;
    ad: AdResult;
    findings: Finding[];
    priorities: Finding[];
  };
};

export type PlayerAnalysis = PlayerSnapshot['results'];

export function analyse(d: PlayerDraft): PlayerAnalysis | null {
  const goal = growthTarget(d.goal), profit = profitability(d.business);
  if (!goal || !profit) return null;
  const gap = growthGap(goal, profit, d.business);
  const ad = adAnalysis(d.ad, profit.contributionRate);
  const list = findings({ answers: d.answers, goal, business: d.business, profit, gap, ad, market: d.market });
  return { goal, profit, gap, ad, findings: list, priorities: priorities(list) };
}

export function snapshot(d: PlayerDraft): PlayerSnapshot | null {
  const results = analyse(d);
  return results && { ...d, answers: cleanAnswers(d.answers), logic: PLAYER_LOGIC_VERSION, surveyVersion: SURVEY_VERSION, results };
}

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

/** Plain text, at most 500 characters, for the consultation request (only sent with consent). */
export function consultationSummary(s: PlayerSnapshot): string {
  const { goal, profit, ad, priorities: top } = s.results;
  return [
    `PLAYER · ${s.goal.business}`,
    s.goal.category && `분야 ${s.goal.category}`,
    `연매출 ${won(goal.current)} → 목표 ${won(goal.target)} (${goal.months}개월)`,
    `월매출 ${won(profit.sales)} · 입력 비용 기준 이익 ${won(profit.profit)}${profit.profitRate === null ? '' : ` (${pct(profit.profitRate)})`}`,
    ad.status === 'running' ? `광고비 ${ad.spend === null ? '미확인' : won(ad.spend)} · ROAS ${ad.roas === null ? '미확인' : pct(ad.roas)}` : ad.status === 'none' ? '광고 미운영' : '광고 분석 미진행',
    top.length ? '점검: ' + top.map(f => f.title).join(' / ') : '',
  ].filter(Boolean).join(' · ').slice(0, 500);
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

/** Compare two saved PLAYER reports of the same business and logic version. */
export function compareReports(newer: PlayerSnapshot, older: PlayerSnapshot) {
  if (newer.logic !== older.logic || newer.goal.business.trim() !== older.goal.business.trim()) return null;
  const a = newer.results, b = older.results;
  const row = (label: string, now: number | null, before: number | null, unit: 'won' | 'pct') => ({
    label, now, before, delta: now !== null && before !== null ? now - before : null, unit,
  });
  const changed = (newer.answers && older.answers)
    ? Object.keys(newer.answers).filter(k => older.answers[k] !== undefined && newer.answers[k] !== older.answers[k]).length
    : 0;
  return {
    rows: [
      row('월평균 매출', a.profit.sales, b.profit.sales, 'won'),
      row('입력 비용 기준 이익률', a.profit.profitRate, b.profit.profitRate, 'pct'),
      row('월평균 광고비', newer.business.adSpend, older.business.adSpend, 'won'),
      row('ROAS', a.ad.roas, b.ad.roas, 'pct'),
      row('목표 대비 현재 연매출', a.goal.currentShareOfTarget, b.goal.currentShareOfTarget, 'pct'),
    ],
    changedAnswers: changed,
  };
}

export { count, ceilCount };
