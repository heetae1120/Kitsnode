'use strict';
const descriptions = Object.freeze({
  advertisers: ['상품 관리', ''],
  bidding: ['입찰 설정', '선택한 상품의 대표 키워드·입찰가와 광고비 한도를 확인합니다.'],
  reservations: ['자동입찰', ''],
  history: ['운영 이력', '확인된 상품별 진행·종료 상태를 봅니다.'],
  calendar: ['광고 운영 보드', '상품별 시작과 종료 시각을 한눈에 확인하세요.'],
});
const title = document.getElementById('section-title');
const description = document.getElementById('section-description');
const requests = document.getElementById('advertiser-requests');
const bidding = document.getElementById('autobid-workspace');
const workspace = document.getElementById('main-workspace');
workspace.dataset.workspaceView = 'reservations';
const productHeadings = Object.freeze({bidding:'상품 선택',reservations:'예약할 상품 선택'});
const updateProductHeading = () => {
  const heading = bidding.querySelector('.product-selection-heading');
  const text = productHeadings[workspace.dataset.workspaceView] || productHeadings.bidding;
  if (heading && heading.textContent !== text) heading.textContent = text;
};
// Keep one mounted product workspace so switching operation views retains
// the selected hierarchy and already loaded data. Login may mount it later.
new MutationObserver(updateProductHeading).observe(bidding,{childList:true,subtree:true});
description.textContent = descriptions.reservations[1];
description.hidden = false;
for (const trigger of document.querySelectorAll('[data-open-section]')) {
  trigger.addEventListener('click', () => document.querySelector('button[data-section="'+trigger.dataset.openSection+'"]')?.click());
}
for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => {
    const item = descriptions[button.dataset.section];
    if (!item) return;
    const section = button.dataset.section;
    title.textContent = item[0]; description.textContent = item[1]; description.hidden = !item[1];
    workspace.dataset.workspaceView = section;
    requests.hidden = !['advertisers','calendar','history'].includes(section);
    bidding.hidden = !['bidding','reservations'].includes(section);
    updateProductHeading();
    for (const other of document.querySelectorAll('[data-section]')) other.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
    workspace.scrollTop = 0;
  });
}
