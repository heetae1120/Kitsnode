import {createRoot} from 'react-dom/client';
import {KeywordOverview,KeywordPlanCards} from '../renderer/keyword-overview';
import type {AdvertisingProfile} from '../renderer/saved-advertising-profiles';
declare global{interface Window{keywordInspect:(input:Record<string,unknown>)=>Promise<unknown>}}
const scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
const profile={id:'44444444-4444-4444-8444-444444444444',revision:1,name:'보조배터리 · 메인 그룹',selected:true,representativeKeyword:'보조배터리',...scope} as AdvertisingProfile;
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
createRoot(document.getElementById('root')!).render(<main><h2>광고입찰 설정</h2><KeywordOverview profile={profile} scope={scope} identity={identity} api={{request:window.keywordInspect}} profiles={{request:async()=>({})}}/>
 <section aria-label="시작 전 변경 검토 예시"><h3>운영 시작 전 · 변경 내용 검토</h3><KeywordPlanCards groups={[{groupId:'grp-one',profileName:profile.name,representativeKeyword:'보조배터리',add:[{keyword:'미니 보조배터리',matchType:'EXACT'} as never],remove:[{keyword:'이전 메인 키워드',matchType:'EXACT'} as never],preserve:[{keyword:'중고',matchType:'PHRASE'} as never]}]}/></section></main>);
