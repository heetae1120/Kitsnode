import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RegisteredProducts} from '../renderer/registered-products';
declare global{interface Window{monitoringCall:(kind:string,input:Record<string,unknown>)=>Promise<unknown>}}
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
const first='33333333-3333-4333-8333-333333333333',second='77777777-7777-4777-8777-777777777777';
const api={list:(input:{connectionId:string})=>window.monitoringCall('portfolio',input)},group={request:(input:Record<string,unknown>)=>window.monitoringCall('group',input)},exposure={read:(input:Record<string,unknown>)=>window.monitoringCall('exposure',input)},session={status:async()=>({status:'authenticated',...identity})};
function Fixture(){const [connectionId,setConnection]=useState(first);return <><button type="button" onClick={()=>setConnection(x=>x===first?second:first)}>광고주 전환</button><RegisteredProducts key={connectionId} dashboardMode identity={identity} connectionId={connectionId} advertiserName={connectionId===first?'가온':'나래'} api={api} session={session} groupAdvertising={group} exposureObservations={exposure} onOpenProduct={target=>{void window.monitoringCall('settings',target);}}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
