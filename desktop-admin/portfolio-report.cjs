'use strict';
const escape=x=>String(x??'확인 불가').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=x=>x==null?'확인 불가':`${Number(x).toLocaleString('ko-KR')}원`;
const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function renderPortfolioSection(snapshot){
 if(!snapshot||snapshot.status!=='ready')return '<section class="report-section"><h2>자동입찰 운영 현황</h2><p>저장 시점의 등록 품목 현황을 확인하지 못했습니다.</p></section>';
 return `<section class="report-section"><h2>자동입찰 운영 현황 · 저장 시점</h2><p>성과 조회 기간과 별개의 현재 설정입니다. 조회 ${escape(new Date(snapshot.observedAtMs).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}))} · 등록 ${snapshot.items.length}개</p><div class="report-table-wrap"><table><thead><tr><th>품목</th><th>저장 입찰 범위</th><th>목표 순위 / 운영 시간</th><th>현재 입찰가</th><th>실행 상태</th><th>당일 광고비 / 실행 예산</th></tr></thead><tbody>${snapshot.items.map(item=>{
  const d=item.draft,s=item.state;
  const windows=d?.windows??s?.settings?.windows??[];
  const reasons={none:'대기',not_configured:'실행 설정 전',execution_disabled:'실행 비활성',permission_required:'권한 확인 필요',target_unverified:'대상 확인 필요',approval_required:'승인 필요',agreement_required:'운영 동의 필요',budget_unavailable:'광고비 확인 필요',budget_reached:'예산 도달',unresolved_attempt:'입찰 요청 확인 필요',already_running:'실행 중',authority_changed:'권한 변경',daily_budget_reached:'예산 도달',admin_stopped:'관리자 중지',review_required:'검토 필요',other:'중지'};
  return `<tr><td>${escape(item.name)}<br>${escape(item.campaignName)} / ${escape(item.groupName)}</td><td>${d?escape(money(d.minBid)+' ~ '+money(d.maxBid)):'초안 없음'}</td><td>${windows.map(w=>escape(`${'월화수목금토일'[w.day]} ${clock(w.startMinute)}~${clock(w.endMinute)} PC ${w.pcRank}위 / 모바일 ${w.mobileRank}위 / 상한 ${money(w.maxBid)}`)).join('<br>')}</td><td>${escape(money(item.currentBid))}</td><td>${!s?'확인 불가':s.inFlight?'입찰 처리 중':s.running?'실행 중':escape(reasons[s.stopReason??s.blockReason]??'확인 필요')}</td><td>${escape(money(s?.spendWon)+' / '+money(s?.dailyBudgetWon))}</td></tr>`;
 }).join('')}</tbody></table></div><p class="scope-note">현재 순위와 상세 입찰 성공·실패 이력은 조회 API가 제공하지 않습니다. 공급자 상품 목록의 전체 포함 여부는 확인되지 않았습니다.${snapshot.unavailableProducts.length?` 설정 확인 실패 ${snapshot.unavailableProducts.length}개.`:''}</p></section>`;
}
module.exports={renderPortfolioSection};
