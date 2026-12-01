'use client';

import {useState, type ComponentType} from 'react';

export type WorkspaceAdvertiser = {id: string; name: string; account: string};
export type WorkspaceSection = 'analysis' | 'bidding' | 'results' | 'report';
export type WorkspacePanel = ComponentType<{advertiser: WorkspaceAdvertiser}>;
const sections: {id: WorkspaceSection; label: string}[] = [
  {id: 'analysis', label: '광고 분석'},
  {id: 'bidding', label: '자동입찰'},
  {id: 'results', label: '실행 결과'},
  {id: 'report', label: '보고서'},
];
const validLabel = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);

// A trusted host must authorize the account list and every panel operation.
// This unmounted shell performs no requests and does not enforce authorization.
export function AutobidAdminWorkspaceCandidate({enabled = false, advertisers = [], panels = {}}: {enabled?: boolean; advertisers?: WorkspaceAdvertiser[]; panels?: Partial<Record<WorkspaceSection, WorkspacePanel>>}) {
  const [selected, setSelected] = useState('');
  const [section, setSection] = useState<WorkspaceSection>('analysis');
  if (!enabled) return null;
  const seen = new Set<string>();
  const accounts = advertisers.filter(item => {
    if (!item || !validLabel(item.id) || !validLabel(item.name) || !validLabel(item.account) || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const advertiser = accounts.find(item => item.id === selected);
  const Panel = panels[section];
  return <main aria-label="광고 운영 작업 공간">
    <h1>광고 운영 작업 공간</h1>
    <p>화면 구성 검토용입니다. 각 구역의 연결 상태를 확인해 주세요.</p>
    {Object.keys(panels).length === 0 && <p>광고 데이터 조회, 입찰 변경과 보고서 생성은 연결되어 있지 않습니다.</p>}
    <label htmlFor="workspace-advertiser">광고주와 광고계정</label>{' '}
    <select id="workspace-advertiser" value={advertiser ? selected : ''} onChange={event => {setSelected(event.target.value); setSection('analysis')}}>
      <option value="">광고주를 선택하세요</option>
      {accounts.map(item => <option key={item.id} value={item.id}>{item.name} · {item.account}</option>)}
    </select>
    {!advertiser && <p>배정된 광고주를 선택하면 분석부터 보고서까지 확인할 수 있습니다.</p>}
    <nav aria-label="광고 운영 메뉴">{sections.map(item => <button key={item.id} type="button" disabled={!advertiser} aria-current={advertiser && section === item.id ? 'page' : undefined} onClick={() => setSection(item.id)}>{item.label}</button>)}</nav>
    {advertiser && <section aria-live="polite">
      <p>{advertiser.name} · {advertiser.account}</p>
      {Panel ? <Panel key={JSON.stringify([advertiser.id, advertiser.account, section])} advertiser={advertiser}/> : <>
        {section === 'analysis' && <><h2>광고 분석</h2><p>상품·키워드와 광고비, 시간대별 성과를 확인할 수 있도록 준비 중입니다.</p><p>시간별 ROAS는 필요한 광고 기여 매출과 광고비가 확인될 때만 표시합니다.</p></>}
        {section === 'bidding' && <><h2>자동입찰</h2><p>합의된 위임 범위 안에서 관리자가 상품별 시간·목표·입찰 한도를 설정할 수 있도록 준비 중입니다.</p><p>실제 입찰 시작과 변경은 연결되어 있지 않습니다.</p></>}
        {section === 'results' && <><h2>실행 결과</h2><p>입찰 변경 내역과 중지·확인 필요 상태를 확인할 수 있도록 준비 중입니다.</p></>}
        {section === 'report' && <><h2>광고주 보고서</h2><p>광고비와 확인 가능한 성과, 실행 결과를 보고서로 정리할 수 있도록 준비 중입니다.</p><p>보고서는 관리자가 확인한 뒤 직접 전달합니다. 자동 발송은 연결되어 있지 않습니다.</p></>}
      </>}
    </section>}
  </main>;
}
