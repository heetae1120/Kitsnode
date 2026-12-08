import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ConnectedProductWorkspace} from '../renderer/connected-product-workspace';
declare global{interface Window{fastSettingsCall:(channel:string,input?:unknown)=>Promise<unknown>}}
const call=(channel:string,input?:unknown)=>window.fastSettingsCall(channel,input);
const scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
function Fixture(){const [target,setTarget]=useState('nad-one');return <><button onClick={()=>setTarget(t=>t==='nad-one'?'nad-two':'nad-one')}>비교 상품 전환</button><ConnectedProductWorkspace identity={identity} accounts={[{scopeId:scope.connectionId,name:'테스트 광고주'}]} initialTarget={{...scope,productId:target,productName:target==='nad-one'?'첫 상품':'다른 상품'}} session={{status:()=>Promise.resolve({status:'authenticated',...identity})}} requests={{read:()=>call('requests')}} catalog={{read:x=>call('catalog',x)}} drafts={{read:x=>call('draft',x),readExact:x=>call('draft',x),save:x=>call('save',x) as never}} advertisingProfiles={{request:x=>call('profiles',x),snapshot:x=>call('snapshot',x)}} executionControls={{status:x=>call('status',x),start:x=>call('start',x),stop:x=>call('stop',x)}} campaignBudget={{request:x=>call('budget',x)}} exposureObservations={{read:x=>call('exposure',x)}}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
