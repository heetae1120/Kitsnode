'use strict';
const descriptions = Object.freeze({
  advertisers: ['광고주 관리', ''],
  analysis: ['광고 분석', ''],
  bidding: ['자동입찰 설정', ''],
  results: ['실행 결과', ''],
  reports: ['보고서', ''],
});
const title = document.getElementById('section-title');
const description = document.getElementById('section-description');
const requests = document.getElementById('advertiser-requests');
const bidding = document.getElementById('autobid-workspace');
const workspace = document.getElementById('main-workspace');
workspace.dataset.workspaceView = 'advertisers';
const productHeadings = Object.freeze({analysis:'분석할 상품 선택',reports:'보고서 상품 선택',bidding:'상품 설정 초안'});
const updateProductHeading = () => {
  const heading = bidding.querySelector('.product-selection-heading');
  const text = productHeadings[workspace.dataset.workspaceView] || productHeadings.bidding;
  if (heading && heading.textContent !== text) heading.textContent = text;
};
// Keep one mounted product workspace so switching analysis/report tabs retains
// the selected hierarchy and already loaded data. Login may mount it later.
new MutationObserver(updateProductHeading).observe(bidding,{childList:true,subtree:true});
for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => {
    const item = descriptions[button.dataset.section];
    if (!item) return;
    const section = button.dataset.section;
    title.textContent = item[0]; description.textContent = item[1];
    workspace.dataset.workspaceView = section;
    requests.hidden = section !== 'advertisers';
    bidding.hidden = !['bidding','analysis','reports'].includes(section);
    updateProductHeading();
    for (const other of document.querySelectorAll('[data-section]')) other.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
  });
}
