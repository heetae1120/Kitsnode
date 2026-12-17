import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CampaignAdvertisingPanel,type CampaignAdvertisingApi} from '../renderer/campaign-advertising-panel';
declare global{interface Window{campaignFixtureRequest:(input:Record<string,unknown>)=>Promise<unknown>}}
const api:CampaignAdvertisingApi={request:input=>window.campaignFixtureRequest(input)};
function Fixture(){const [other,setOther]=useState(false);return <><button onClick={()=>setOther(v=>!v)}>캠페인 전환</button><CampaignAdvertisingPanel simple={new URLSearchParams(location.search).has('simple')} api={api} identity={{actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'}} connectionId="33333333-3333-4333-8333-333333333333" campaignId={other?'cmp-two':'cmp-one'} campaignName={other?'캠페인 B':'QP1000C'}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
