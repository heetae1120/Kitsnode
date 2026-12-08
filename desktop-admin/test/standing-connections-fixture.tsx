import React from 'react';
import {createRoot} from 'react-dom/client';
import {ManagedConnections} from '../renderer/managed-connections';
const host=window as unknown as {fixtureCall:(input:unknown)=>Promise<unknown>;fixtureStatus:()=>Promise<unknown>;fixtureChanged:()=>Promise<void>};
createRoot(document.getElementById('root')!).render(<ManagedConnections identity={{actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'}} session={{status:()=>host.fixtureStatus()}} api={{request:input=>host.fixtureCall(input)}} accounts={[{scopeId:'33333333-3333-4333-8333-333333333333',name:'Synthetic connected advertiser',adAccountId:'456',customerId:'123'}]} onChanged={()=>void host.fixtureChanged()}/>);
