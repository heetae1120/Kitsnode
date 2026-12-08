import {createRoot} from 'react-dom/client';import {RegisteredProducts} from '../renderer/registered-products';
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
const api={list:(input:{connectionId:string})=>(window as unknown as {dashboardRead:(input:unknown)=>Promise<unknown>}).dashboardRead(input)};
const session={status:async()=>({status:'authenticated',...identity})};
createRoot(document.getElementById('root')!).render(<RegisteredProducts dashboardMode identity={identity} connectionId='33333333-3333-4333-8333-333333333333' advertiserName='유니킴' api={api} session={session}/>);
