import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RegisteredProducts} from '../renderer/registered-products';
import {ReservationEditor} from '../renderer/reservation-editor';
import type {ReservationProduct,ReservationServices} from '../renderer/batch-reservation';

declare global{interface Window{reservationFixture:(channel:string,input:unknown)=>Promise<unknown>;}}
const connectionId='33333333-3333-4333-8333-333333333333';
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
const session={status:async()=>({status:'authenticated',...identity})};
const call=(channel:string,input:unknown)=>window.reservationFixture(channel,input);
const portfolio={list:(input:unknown)=>call('portfolio',input)};
const services:ReservationServices={profiles:{request:x=>call('profiles',x)},campaign:{request:x=>call('campaign',x)},group:{request:x=>call('group',x)},cross:{request:x=>call('cross',x)},execution:{preflight:x=>call('preflight',x),start:x=>call('start',x)},schedule:{cancel:(input:unknown)=>call('cancel',input),status:x=>call('schedule',x)}};
function Dashboard(){
 const [targets,setTargets]=useState<ReservationProduct[]|null>(null);
 return <div className="layout"><nav>테스트</nav><main id="main-workspace">{targets?<ReservationEditor management={<p>관리</p>} identity={identity} connectionId={connectionId} initialTargets={targets} services={services} portfolio={portfolio} onProducts={()=>setTargets(null)}/>:<RegisteredProducts identity={identity} connectionId={connectionId} advertiserName="검증 계정" session={session} api={portfolio} advertisingProfiles={services.profiles} boardLayout dashboardMode onBatchReserve={setTargets}/>}</main></div>;
}
createRoot(document.getElementById('root')!).render(<Dashboard/>);
