/**
 * 90-day action plan (PDF pp.4–5 "마지막 문항": 가장 먼저 바꿀 문제 / 최근 사례 또는 수치 /
 * 2주 안의 첫 행동 / 실행 책임자 / 90일 뒤 지표와 목표).
 *
 * The plan is optional. Suggestions come from the report's own findings and the stage
 * strategies; nothing here creates numbers. A current metric value is filled in only when
 * the diagnosis already measured it, and the target is always the user's own.
 * The three timeline phases (DAY 01–14 / 15–30 / 31–90) are a web-service proposal, not
 * part of the PDF, and every phase text can be edited.
 */
import { won, pct } from './analysis';
import type { Finding, FindingArea } from './insights';
import type { PlayerAnalysis } from './document';
import { SURVEY_PARTS } from './survey';
import type { StageStrategy } from './strategies';

export const PLAN_PHASES = [
  { key: 'd14', range: 'DAY 01–14', label: '첫 행동 및 개선 준비' },
  { key: 'd30', range: 'DAY 15–30', label: '개선안 적용' },
  { key: 'd90', range: 'DAY 31–90', label: '결과 확인 및 추가 개선' },
] as const;
export type PlanPhaseKey = typeof PLAN_PHASES[number]['key'];

export const OWNER_KINDS = [['ceo', '대표'], ['manager', '담당자'], ['lead', '팀장'], ['partner', '외부 협업 파트너'], ['custom', '직접 입력']] as const;
export type OwnerKind = typeof OWNER_KINDS[number][0] | '';

export type ActionPlan = {
  source: 'finding' | 'strategy' | 'custom';
  /** Finding title or strategy part, to match the suggestion it came from. */
  ref: string;
  problem: string;
  /** "Recent case or number". `evidenceSource` says where it came from. */
  evidence: string;
  evidenceSource: 'diagnosis' | 'user' | 'unknown';
  firstAction: string;
  ownerKind: OwnerKind;
  owner: string;
  metric: string;
  current: string;
  target: string;
  phases: Record<PlanPhaseKey, string>;
};

export type PlanSuggestion = {
  source: 'finding' | 'strategy';
  ref: string;
  problem: string;
  evidence: string;
  firstAction: string;
  metric: string;
  /** Measured by this diagnosis; '' when not measured. */
  current: string;
};

const ACTION: Record<FindingArea, string> = {
  profit: '판매가·상품 원가·판매 변동비를 상품별로 한 표에 정리하고, 매출보다 큰 비용 항목을 표시하세요.',
  cash: '앞으로 3개월의 재고 매입 일정과 판매 대금 입금 시점을 한 표로 정리하세요.',
  growth: '목표 월 판매량을 판매 채널별로 나눠 보고, 가장 먼저 늘릴 채널 하나를 정하세요.',
  ads: '광고 대상 상품의 실제 마진을 확인하고, 손익분기 ROAS보다 낮은 캠페인을 목록으로 정리하세요.',
  inventory: '상품별 재고 개월 수를 계산하고 재발주 기준을 다시 정하세요.',
  operation: '가격을 바꾼 기간의 판매량과 상품당 공헌이익을 나란히 비교하세요.',
  market: '대표 검색어 3개의 월 검색량과 경쟁 상품의 가격·구성을 조사하세요.',
  marketing: '채널별 신규 고객 수와 마케팅 비용을 나눠 신규 고객 한 명당 비용을 계산하세요.',
  organization: '최근 한 달의 승인 요청을 모아 가장 자주 반복된 결정 하나를 고르세요.',
  branding: '채널별 상세페이지와 광고 문구의 첫 문장을 한 장에 모아 비교하세요.',
};

/** Metric to watch and its current value, only from what this diagnosis measured. */
function metricFor(f: Finding, r: PlayerAnalysis): { metric: string; current: string } {
  const { profit: p, ad } = r;
  switch (f.area) {
    case 'profit': return { metric: '월 이익률', current: p.profitRate === null ? '' : pct(p.profitRate) };
    case 'ads': return { metric: 'ROAS', current: ad.roas === null ? '' : pct(ad.roas) };
    case 'growth': return { metric: '월평균 매출', current: won(p.sales) };
    case 'inventory': return { metric: '재고 개월 수', current: '' };
    case 'cash': return f.kind === 'unverified' ? { metric: '확인된 비용 항목 수', current: '' } : { metric: '가용 운영자금', current: '' };
    case 'operation': return { metric: '광고비 차감 전 공헌이익률', current: p.contributionRate === null ? '' : pct(p.contributionRate) };
    case 'market': return { metric: '대표 검색어 월 검색량', current: '' };
    case 'marketing': return { metric: f.title.includes('유입') ? '월 신규 고객 수' : '신규 고객 1명당 획득 비용', current: f.title.includes('유입') || ad.cpa === null ? '' : won(ad.cpa) };
    case 'organization': return { metric: '승인 대기로 늦어진 업무 건수', current: '' };
    case 'branding': return { metric: '핵심 메시지가 일치하는 채널 수', current: '' };
  }
}

export function planSuggestions(r: PlayerAnalysis, strategies: StageStrategy[]): PlanSuggestion[] {
  const fromFindings = r.priorities.map(f => ({
    source: 'finding' as const, ref: f.title, problem: f.title,
    evidence: f.evidence.join(' / '), firstAction: ACTION[f.area], ...metricFor(f, r),
  }));
  const fromStrategies = strategies.map(s => ({
    source: 'strategy' as const, ref: s.part, problem: `${SURVEY_PARTS[s.part].label} · ${s.text}`,
    evidence: '', firstAction: '', metric: '', current: '',
  }));
  return [...fromFindings, ...fromStrategies];
}

export const emptyPhases: Record<PlanPhaseKey, string> = { d14: '', d30: '', d90: '' };
export function planFrom(s: PlanSuggestion | null): ActionPlan {
  return {
    source: s?.source ?? 'custom', ref: s?.ref ?? '', problem: s?.problem ?? '',
    evidence: s?.evidence ?? '', evidenceSource: s?.evidence ? 'diagnosis' : 'unknown',
    firstAction: s?.firstAction ?? '', ownerKind: '', owner: '',
    metric: s?.metric ?? '', current: s?.current ?? '', target: '', phases: { ...emptyPhases, d14: s?.firstAction ?? '' },
  };
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
/** Restore a plan from storage, keeping only known fields within length limits. */
export function cleanPlan(raw: unknown): ActionPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const phases = (r.phases && typeof r.phases === 'object' ? r.phases : {}) as Record<string, unknown>;
  const plan: ActionPlan = {
    source: r.source === 'finding' || r.source === 'strategy' ? r.source : 'custom',
    ref: text(r.ref, 200), problem: text(r.problem, 200), evidence: text(r.evidence, 300),
    evidenceSource: r.evidenceSource === 'diagnosis' || r.evidenceSource === 'user' ? r.evidenceSource : 'unknown',
    firstAction: text(r.firstAction, 200),
    ownerKind: OWNER_KINDS.some(([k]) => k === r.ownerKind) ? r.ownerKind as OwnerKind : '',
    owner: text(r.owner, 60), metric: text(r.metric, 60), current: text(r.current, 40), target: text(r.target, 40),
    phases: { d14: text(phases.d14, 200), d30: text(phases.d30, 200), d90: text(phases.d90, 200) },
  };
  return plan.problem.trim() ? plan : null;
}

export const ownerLabel = (p: ActionPlan) => p.ownerKind === 'custom' || !p.ownerKind ? p.owner.trim() || '미정' : OWNER_KINDS.find(([k]) => k === p.ownerKind)![1] + (p.owner.trim() ? ` · ${p.owner.trim()}` : '');
