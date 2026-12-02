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
for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => {
    const item = descriptions[button.dataset.section];
    if (!item) return;
    title.textContent = item[0]; description.textContent = item[1]; requests.hidden = button.dataset.section !== 'advertisers'; bidding.hidden = button.dataset.section !== 'bidding';
    for (const other of document.querySelectorAll('[data-section]')) other.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
  });
}
