import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RegisteredProducts} from '../renderer/registered-products';
import {ConnectedProductWorkspace} from '../renderer/connected-product-workspace';
import type {MonitoredProduct} from '../renderer/product-advertising-monitor';

declare global{interface Window{studioRequest:(channel:string,input?:unknown)=>Promise<unknown>;}}
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333';
const identity={actorId,sessionId},session={status:async()=>({status:'authenticated',...identity})};
const call=(channel:string,input?:unknown)=>window.studioRequest(channel,input);
const profiles={request:(input:unknown)=>call('profiles',input),snapshot:(input:unknown)=>call('snapshot',input),keywords:(input:unknown)=>call('keywords',input)};
const portfolio={list:(input:unknown)=>call('portfolio',input)};
const drafts={read:(input:unknown)=>call('draft',input),readExact:(input:unknown)=>call('draft',input),save:(input:unknown)=>call('draftSave',input) as never};
function Fixture(){
 const [product,setProduct]=useState<MonitoredProduct|null>(null),[page,setPage]=useState('products');
 const compact=new URLSearchParams(location.search).has('compact');
 return <main>{page==='products'?<RegisteredProducts identity={identity} connectionId={connectionId} advertiserName="검증 계정" session={session} api={portfolio} advertisingProfiles={profiles} boardLayout dashboardMode onOpenProduct={value=>{setProduct(value);setPage('bidding');}}/>:
 <ConnectedProductWorkspace studio compactBid={compact&&page==='bidding'} portfolio={portfolio} onChooseOperatingProduct={setProduct} onOpenReservation={()=>setPage('reservation')} identity={identity} accounts={[{scopeId:connectionId,name:'검증 계정'}]} initialTarget={product} session={session} requests={{read:()=>call('requests')}} catalog={{read:x=>call('catalog',x)}} drafts={drafts} advertisingProfiles={profiles} groupAdvertising={compact?{request:x=>call('group',x)}:undefined} onViewOperations={()=>setPage('products')}/>}</main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
