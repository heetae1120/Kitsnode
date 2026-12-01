import React from 'react';
import {createRoot} from 'react-dom/client';
import {AutobidCoreConsole} from '../../src/components/store/autobid-core-console';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const product={id:'33333333-3333-4333-8333-333333333333',account:'계정 A',campaign:'캠페인 A',group:'그룹 A',product:'상품 A'};
let session={userId:owner,accessToken:'token-owner'};
Object.assign(window,{changeCoreMember:()=>{session={userId:other,accessToken:'token-other'}},refreshCoreToken:()=>{session={userId:owner,accessToken:'token-new'}}});
const client={getSession:async()=>session,request:async(token:string,body:unknown)=>{const r=await fetch('/api',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error('unavailable');return r.json()}};
createRoot(document.getElementById('root')!).render(<AutobidCoreConsole enabled userId={owner} products={[product]} client={client}/>);
