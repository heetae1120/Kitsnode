import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {OperationsCalendar} from '../renderer/operations-calendar';
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'},connectionId='33333333-3333-4333-8333-333333333333';
const today=new Date(Date.now()+32400000).toISOString().slice(0,10),day=(new Date(Date.now()+32400000).getUTCDay()+6)%7;
const profiles=[1,2,3].map((n)=>({id:`44444444-4444-4444-8444-44444444444${n}`,revision:2,selected:true,name:['등록한 예약','저장만 한 설정','버전이 다른 예약'][n-1],campaignId:'cmp-'+n,groupId:'grp-'+n,productId:'nad-'+n,settings:{minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:[{day,startMinute:900,endMinute:960,pcRank:1,mobileRank:1,maxBid:5000}]},representativeKeyword:'키워드 '+n,searchSurface:'shopping',device:'pc',schedule:{mode:'dated',startDate:today,endDate:today,endAction:'stop_ad'}}));
const ready={status:'ready',...identity,connectionId};
const otherConnection='55555555-5555-4555-8555-555555555555';
const allProducts=new URLSearchParams(location.search).has('products');
const api={request:async (scope:Record<string,unknown>)=>({...ready,connectionId:scope.connectionId,items:scope.connectionId===connectionId?profiles:[]}),keywords:async (scope:Record<string,string>)=>({...ready,...scope,period:'last30days',observedAtMs:Date.now(),truncated:false,rows:[{keyword:allProducts?'검색어 '+scope.productId:'실적 확인 검색어',impressions:27,clicks:11,cost:0,directConversionRate:null}]})};
const schedule={status:async(input:Record<string,unknown>)=>({...ready,...input,record:input.profileId===profiles[1].id?null:{phase:allProducts?'running':'off_confirmed',profileRevision:input.profileId===profiles[2].id?1:2,updatedAtMs:Date.now(),reason:null,lastBoundaryAtMs:null}})};
const boardLayout=new URLSearchParams(location.search).has('board');
const groupAdvertising={request:async (scope:Record<string,unknown>)=>({...ready,...scope,status:'ready',groupEnabled:false,campaignEnabled:false,adEnabled:scope.productId==='nad-4',automationRunning:false,inFlight:false,writeEnabled:true,servingEligible:false,groupStatus:null,campaignStatus:null,adStatus:null,fetchedAtMs:Date.now()})};
const crossExclusions={request:async (scope:Record<string,unknown>)=>({...ready,campaignId:scope.campaignId,inspection:{groups:[{groupId:'grp-1',productId:'nad-1',rows:[{keyword:'현재 제외 검색어',matchType:'EXACT'}]}]}})};
const accounts=[{scopeId:connectionId,name:'검증 업체'},{scopeId:otherConnection,name:'다른 업체'}];
const portfolio={list:async ({connectionId:scope}:{connectionId:string})=>({...ready,connectionId:scope,items:scope===connectionId?[
 {campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',name:'예약 상품',groupName:'첫째 그룹'},
 {campaignId:'cmp-4',groupId:'grp-4',productId:'nad-4',name:'설정 없는 상품',groupName:'넷째 그룹'},
]:[{campaignId:'cmp-4',groupId:'grp-4',productId:'nad-4',name:'다른 업체 상품',groupName:'다른 그룹'}]})};
function Fixture(){
 const [advertiser,setAdvertiser]=useState(connectionId);
 return <>{allProducts&&<button type="button" onClick={()=>setAdvertiser(otherConnection)}>광고주 변경</button>}<OperationsCalendar identity={identity} accounts={allProducts?accounts:[accounts[0]]} selectedConnectionId={allProducts?advertiser:undefined} portfolio={allProducts?portfolio:undefined} api={api} advertisingSchedule={schedule} boardLayout={boardLayout} groupAdvertising={groupAdvertising} crossExclusions={crossExclusions}/></>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
