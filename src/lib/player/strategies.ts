/**
 * Revenue stage × operating style → strategy to review.
 *
 * Status: DRAFT written for the v2 survey (status 'draft' below). It is NOT the confirmed
 * planning material. 「기업 운영 진단지 작성.pdf」 pages 3–4 map the earlier 12-question codes
 * (D/E, C/A, L/T, F/I) to stages; those axes differ from the v2 areas, so the lines here were
 * rewritten for the v2 poles. Where a line follows a PDF cell closely, `from` names that cell.
 *
 * Stages are reference strategies, not maturity grades. A line is something to review, never
 * a statement that the business has that problem.
 */
import { SURVEY_PARTS, type Pole, type SurveyPart, type OperatingStyle } from './survey';

export const STRATEGY_VERSION = 'player-strategy-2026-12-draft1';
export const STRATEGY_STATUS = 'draft' as const;

export type RevenueStage = '1' | '10' | '100';
export type StageChoice = RevenueStage | 'other' | '';
export const STAGES: Record<RevenueStage, { label: string; focus: string }> = {
  '1': { label: '연매출 1억 원대', focus: '상품 및 고객 검증, 안정적인 판매 구조, 초기 비용 관리, 반복 업무 정리' },
  '10': { label: '연매출 10억 원대', focus: '상품별 수익성, 채널 확대, 광고 효율, 조직 운영 체계, 브랜드 경험 정립' },
  '100': { label: '연매출 100억 원대', focus: '사업 포트폴리오, 투자 우선순위, 조직별 의사결정, 채널별 실질 기여도, 브랜드 확장 전략' },
};
export const STAGE_ORDER = Object.keys(STAGES) as RevenueStage[];

/** User's own reference stage. Kept apart from the actual current sales figure. */
export type BusinessScale = {
  stage: StageChoice;
  /** Whether the chosen stage reflects current sales or a scale experienced in the past. */
  basis: 'current' | 'past' | '';
  /** Free text when stage is 'other' (e.g. "30억 원대"). */
  note: string;
};
export const emptyScale: BusinessScale = { stage: '', basis: '', note: '' };
export const isRevenueStage = (s: StageChoice | undefined): s is RevenueStage => s === '1' || s === '10' || s === '100';
export function scaleLabel(s: BusinessScale | undefined) {
  if (!s || !s.stage) return '선택하지 않음';
  const name = isRevenueStage(s.stage) ? STAGES[s.stage].label : s.note.trim() ? `기타 · ${s.note.trim()}` : '기타';
  return s.basis === 'past' ? `${name} (과거 경험 기준)` : s.basis === 'current' ? `${name} (현재 기준)` : name;
}

type Line = { text: string; from?: string };
type Table = Record<SurveyPart, Record<Pole | 'balanced', Record<RevenueStage, Line>>>;

export const STRATEGIES: Table = {
  planning: {
    a: {
      '1': { text: '세운 계획 중 가장 확신이 낮은 가정 하나를 골라, 고객 문제와 지불 의사를 작은 규모로 먼저 확인해 보세요.' },
      '10': { text: '주력 상품에 예산을 집중하되, 신규 상품·사업 테스트에 쓸 예산 범위를 계획 안에 따로 정해 두세요.' },
      '100': { text: '사업별 수익성과 성장 여력을 비교해 투자 확대·유지·축소 대상을 정하세요.', from: 'PDF p.3 D·100억' },
    },
    b: {
      '1': { text: '새 고객층 하나를 골라 샘플 판매나 유료 파일럿으로 지불 의사를 확인하고, 다음 시험을 이어갈 기준을 기록해 두세요.', from: 'PDF p.3 E·1억' },
      '10': { text: '새 채널이나 상품 하나에 시험 예산을 배정하고 확대·중단 기준을 미리 정하세요.', from: 'PDF p.3 E·10억' },
      '100': { text: '신사업별로 다음 투자 조건을 정하고 고객 검증 결과에 따라 예산을 나눠 집행하세요.', from: 'PDF p.3 E·100억' },
    },
    balanced: {
      '1': { text: '확인하고 싶은 고객 문제 하나를 정해 작은 상품 테스트를 계획하고, 결과에 따라 다음 단계를 정하세요.' },
      '10': { text: '주력 상품 계획과 신규 테스트 예산을 나눠 관리하고, 테스트마다 확대·중단 기준을 정하세요.' },
      '100': { text: '사업별 성장 여력을 비교하는 기준과 신사업 검증 조건을 함께 정해 투자 우선순위를 검토하세요.' },
    },
  },
  marketing: {
    a: {
      '1': { text: '첫 구매 고객이 어디서 들어오는지 기록하고, 그중 다시 구매한 고객이 있는지 함께 확인해 보세요.' },
      '10': { text: '채널별 고객 획득 비용과 첫 구매에서 남는 이익을 함께 보고 예산을 다시 나눠 보세요.', from: 'PDF p.4 C·10억' },
      '100': { text: '채널별 광고 성과가 겹쳐 집계되지 않는지 확인하고, 신규 고객 확보가 실제 추가 매출에 얼마나 기여하는지 검토하세요.', from: 'PDF p.4 C·100억' },
    },
    b: {
      '1': { text: '다시 구매한 고객에게 다시 찾은 이유를 묻고, 그 표현을 처음 보는 고객을 위한 소개 문구에 활용해 보세요.' },
      '10': { text: '재구매율과 재구매 고객에게서 남는 이익을 확인하고, 목표 매출에 필요한 신규 고객 유입도 함께 점검하세요.' },
      '100': { text: '기존 고객과 신규 고객의 매출 성장 기여도를 나눠 보고, 캠페인별 도달 고객의 중복을 검토하세요.', from: 'PDF p.4 A·100억' },
    },
    balanced: {
      '1': { text: '첫 구매 고객 수와 재구매 고객 수를 같은 기간 기준으로 함께 기록해 보세요.' },
      '10': { text: '고객 획득 비용, 재구매율, 채널별 이익을 한 표에서 비교해 예산 배분 기준을 정하세요.' },
      '100': { text: '신규·기존 고객별 성장 기여도와 광고 중복 효과를 함께 검토하세요.' },
    },
  },
  organization: {
    a: {
      '1': { text: '반복 업무의 기준을 한 장으로 정리하고, 외주사·협업자별로 맡은 역할을 분명히 해 보세요.', from: 'PDF p.4 L·1억' },
      '10': { text: '최근 한 달의 승인 요청을 모아 가장 자주 반복된 결정부터 담당자에게 넘길 수 있는지 검토하세요.', from: 'PDF p.4 L·10억' },
      '100': { text: '전사 공통 정책으로 정할 항목과 사업부가 결정할 항목을 구분하고, 결재 대기가 줄었는지 확인하세요.', from: 'PDF p.4 L·100억' },
    },
    b: {
      '1': { text: '협업자에게 맡긴 일 하나에 대해 완료 기준과 확인 날짜를 합의하세요.', from: 'PDF p.4 T·1억' },
      '10': { text: '팀별 목표와 예산 한도를 정하고, 담당자가 내린 결정의 결과를 월 1회 검토하세요.', from: 'PDF p.4 T·10억' },
      '100': { text: '사업부가 독립적으로 결정할 항목과 전사 합의가 필요한 가격·브랜드 정책을 구분하세요.', from: 'PDF p.4 T·100억' },
    },
    balanced: {
      '1': { text: '반복 업무의 기준과 협업자가 스스로 정해도 되는 범위를 함께 정리해 보세요.' },
      '10': { text: '공통 업무 기준과 담당자의 의사결정 범위를 문서로 나눠 정리하세요.' },
      '100': { text: '사업부별 운영 자율성과 전사 공통 정책을 구분하는 기준을 정하세요.' },
    },
  },
  branding: {
    a: {
      '1': { text: '브랜드 핵심 메시지 하나를 정하고, 고객이 그 메시지에 실제로 반응하는지 문의와 후기로 확인해 보세요.' },
      '10': { text: '주력 상품의 핵심 약속이 광고·상세페이지·고객 응대에서 일치하는지 점검하세요.', from: 'PDF p.4 F·10억' },
      '100': { text: '브랜드별 역할을 정리하고, 채널별로 표현을 달리해도 되는 범위를 정하세요.' },
    },
    b: {
      '1': { text: '채널별로 바꿔 쓴 표현 중 반응이 좋았던 것을 모아, 어디서든 공통으로 쓸 핵심 메시지 하나를 정리해 보세요.' },
      '10': { text: '판매 채널별 표현은 유지하되, 모든 채널에 공통으로 남겨야 할 브랜드 경험을 정해 두세요.' },
      '100': { text: '신규 브랜드와 기존 브랜드가 각각 누구를 위한 것인지 정리하고 역할이 겹치는 라인을 조정하세요.', from: 'PDF p.4 I·100억' },
    },
    balanced: {
      '1': { text: '브랜드 핵심 메시지를 정하고, 채널별로 바꿔 써도 되는 표현을 함께 정리해 보세요.' },
      '10': { text: '채널별 표현과 브랜드 경험의 일관성을 함께 점검하세요.' },
      '100': { text: '브랜드별 역할과 채널별 표현 전략을 함께 관리하세요.' },
    },
  },
};

export type StageStrategy = { part: SurveyPart; lean: Pole | 'balanced'; leanLabel: string; text: string; from?: string };

/** Strategies for the chosen stage, one per area whose style could be calculated. */
export function stageStrategies(stage: StageChoice | undefined, style: OperatingStyle): StageStrategy[] {
  if (!isRevenueStage(stage)) return [];
  return (Object.keys(STRATEGIES) as SurveyPart[]).flatMap(part => {
    const s = style[part];
    if (!s || s.lean === null) return [];
    const line = STRATEGIES[part][s.lean][stage];
    const p = SURVEY_PARTS[part];
    return [{ part, lean: s.lean, leanLabel: s.lean === 'balanced' ? '균형' : p[s.lean], text: line.text, from: line.from }];
  });
}
