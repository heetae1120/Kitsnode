import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from '../renderer/group-advertising-panel';
declare global{interface Window{groupFixtureRequest:(input:Record<string,unknown>)=>Promise<unknown>}}
const api:GroupAdvertisingApi={request:input=>window.groupFixtureRequest(input)};
function Fixture(){const [other,setOther]=useState(false);return <><button onClick={()=>setOther(v=>!v)}>상품 전환</button><GroupAdvertisingPanel api={api} identity={{actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'}} connectionId="33333333-3333-4333-8333-333333333333" campaignId="cmp-one" groupId={other?'grp-two':'grp-one'} productId={other?'nad-two':'nad-one'} groupName={other?'그룹 B':'그룹 A'}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
