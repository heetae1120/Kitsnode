// Draft only. Not mounted or approved for actual bidding. The server must
// authenticate the owner and bind this scope/revision in its own transaction.
export const AUTOBID_LIVE_CONSENT_DRAFT = Object.freeze({
 version:'autobid-live-draft-v1',
 sha256:'6adbd8478f6b2e9fffe5f338e3e73ddd4e5daf2eb48f7b5365d851d5dd185b3f',
 text:'본인은 선택한 네이버 쇼핑 광고 상품에 대해 키츠노드가 설정한 요일과 시간, 목표 순위, 입찰가 한도 및 변경폭에 따라 실제 입찰가 변경을 요청하는 것에 동의합니다. 실제 광고비가 발생할 수 있으며 최대 입찰가는 일일 광고비 한도가 아닙니다. 목표 순위와 노출은 보장되지 않습니다. 키츠노드를 통해 입찰을 관리하고 외부에서 설정이 변경되거나 변경 결과가 확인되지 않으면 자동입찰이 중지될 수 있습니다. 언제든 중지하거나 동의를 철회할 수 있으나 이미 전송된 요청은 즉시 취소되지 않을 수 있습니다.\n'
});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
export function isLiveConsentDraftAcceptance(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const keys=['accepted','scopeId','ruleVersion','policyVersion','policyHash'];
 if(Object.keys(input).length!==keys.length||!keys.every(k=>Object.hasOwn(input,k)))return false;
 return input.accepted===true&&uuid(input.scopeId)&&Number.isSafeInteger(input.ruleVersion)&&input.ruleVersion>=0&&input.policyVersion===AUTOBID_LIVE_CONSENT_DRAFT.version&&input.policyHash===AUTOBID_LIVE_CONSENT_DRAFT.sha256;
}
