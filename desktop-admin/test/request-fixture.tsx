import React from 'react';import {createRoot} from 'react-dom/client';import {RequestWorkspace} from '../renderer/request-workspace';
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const a='33333333-3333-4333-8333-333333333333',b='44444444-4444-4444-8444-444444444444';
const adapter={identity:{actorId,sessionId},accounts:[{scopeId:a,name:'광고주 가'},{scopeId:b,name:'광고주 나'}],load:async(scopeId:string)=>({status:'ready' as const,actorId,sessionId,scopeId,loadId:'55555555-5555-4555-8555-555555555555',revision:1,preferences:scopeId===a?{days:[0],startMinute:540,endMinute:1080,minBid:100,maxBid:500,dailyBudget:30000,notes:'가 요청'}:null}),save:async()=>{await new Promise(r=>setTimeout(r,200));return {status:'saved' as const,revision:2}}};
createRoot(document.getElementById('advertiser-requests')!).render(<RequestWorkspace adapter={adapter}/>);
