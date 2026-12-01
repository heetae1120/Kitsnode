'use strict';
const descriptions = Object.freeze({
  advertisers: ['광고주 관리', '광고주와 광고계정, 전달받은 운영 조건을 관리할 수 있도록 준비하고 있습니다.'],
  analysis: ['광고 분석', '광고 상품·키워드와 시간대별 성과를 확인할 수 있도록 준비하고 있습니다.'],
  bidding: ['자동입찰 설정', '합의된 범위 안에서 시간과 입찰 한도를 설정할 수 있도록 준비하고 있습니다.'],
  results: ['실행 결과', '자동입찰 상태와 변경 결과를 확인할 수 있도록 준비하고 있습니다.'],
  reports: ['보고서', '광고주별 성과 보고서를 만들 수 있도록 준비하고 있습니다.'],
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
