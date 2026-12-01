import React from 'react';
import {createRoot} from 'react-dom/client';
import {AutobidCoreConsole} from '../../src/components/store/autobid-core-console';
const id='11111111-1111-4111-8111-111111111111';
const product={id,account:'계정 A',campaign:'캠페인',group:'그룹',product:'시험 상품'};
const rule={revision:4,minBid:50,maxBid:1000,maxChange:100,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:800}]};
const calls:unknown[]=[];let token='one';let finishStart:(x:unknown)=>void=()=>{};
const client={getSession:async()=>({userId:'member',accessToken:token}),request:async(_token:string,body:unknown)=>{
 calls.push(body);const action=(body as {action:string}).action;
 if(action==='view')return {ok:true,mode:'review',execution:'disabled',product,rule,controlVersion:9,status:'stopped',running:false,inFlight:false,testControls:false,canStart:false,result:{at:1800000000000,currentBid:600,proposedBid:700,outcome:'calculated',reason:'',afterStop:false,attemptRuleRevision:1,attemptControlVersion:8,attemptProduct:'상품 A',matchesCurrentRule:true}};
 if(action==='start')return await new Promise(resolve=>{finishStart=resolve});
 if(action==='stop')return {ok:true,mode:'review',execution:'disabled',inFlight:true};
 return {ok:true,mode:'review',execution:'disabled'};
}};
Object.assign(window,{coreFixture:{calls,changeToken:()=>{token='two'},finishStart:()=>finishStart({ok:true,mode:'review',execution:'disabled'})}});
createRoot(document.getElementById('root')!).render(<AutobidCoreConsole enabled userId="member" products={[product]} client={client}/>);
