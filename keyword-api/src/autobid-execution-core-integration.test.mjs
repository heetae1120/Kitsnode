import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidCoreAssembly} from './autobid-execution-core-integration.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';
const ruleId='11111111-1111-4111-8111-111111111111',slotId='22222222-2222-4222-8222-222222222222',attemptId='33333333-3333-4333-8333-333333333333';
const now=Date.parse('2026-11-30T00:00:00Z'),window={day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:2,maxBid:900};
function fixture(){
 let bid=600,intent=null,sends=0,reads=0,done=null,available=true,consumed=false;const events=[];
 const claim={attemptId,ruleId,slotId,ruleVersion:1,slotMs:now,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',confirmedBid:600,minBid:50,maxBid:1000,windowMaxBid:900,maxChange:100,windowStartsAtMs:now,windowEndsAtMs:now+3600000,singleWriterAgreement:true,windows:[window]};
 const store={async claim(){events.push('claim');if(!available)return null;available=false;return claim},async markSending(x){events.push('intent');intent=x;return true},async finish(x){events.push('finish');done=x;return {recorded:true,controlState:'running'}},async stop(){return {stopped:true,inFlight:!!intent}}};
 const naverBody=()=>({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:bid,useGroupBidAmt:false}});
 const fetcher=async(_url,opts)=>{if(opts.method==='PUT'){events.push('put');sends++;bid=JSON.parse(opts.body).adAttr.bidAmt}else{events.push('provider_get');reads++}return new Response(JSON.stringify(naverBody()),{status:200,headers:{'content-type':'application/json'}})};
 const snapshot=async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:now});
 const quote=(device,position,value)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid:value,fetchedAt:now});
 const deps={enabled:true,store,read:snapshot,estimate:async()=>({pc:quote('PC',1,800),mobile:quote('MOBILE',2,700)}),verifyAuthority:async()=>true,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,now:()=>now,adapterFor:async x=>createNaverProductBidAdapter({enabled:true,apiKey:'synthetic',secretKey:'synthetic',customerId:'123',fetcher,now:()=>now,verifyIntent:async p=>{if(consumed||intent?.attemptId!==x.attemptId||p.intentId!==x.attemptId||p.customerId!==x.customerId||p.targetId!==x.productId||p.groupId!==x.groupId||p.expectedBid!==x.expectedBid||p.desiredBid!==intent.proposedBid)return false;consumed=true;return true}})};
 return {deps,events,claim,get sends(){return sends},get reads(){return reads},get done(){return done},setQuote:fn=>deps.estimate=fn};
}
test('calculation, durable intent and product adapter agree on a single bounded synthetic update',async()=>{
 const f=fixture(),r=await createAutobidCoreAssembly(f.deps).execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now});
 assert.equal(r.status,'applied');assert.equal(r.providerAtomicity,'unverified');assert.equal(f.sends,1);assert.equal(f.reads,2);assert.equal(f.done.status,'applied');assert.deepEqual(f.events,['claim','intent','provider_get','put','provider_get','finish']);
});
test('disabled and unsupported estimates cannot construct or call transport',async()=>{
 const f=fixture();let built=0;f.deps.adapterFor=async()=>{built++;throw Error('unexpected')};
 assert.equal((await createAutobidCoreAssembly({...f.deps,enabled:false}).execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now})).reason,'disabled');
 f.setQuote(async()=>({pc:null,mobile:null}));assert.equal((await createAutobidCoreAssembly(f.deps).execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now})).status,'blocked');assert.equal(built,0);assert.equal(f.sends,0);
});
test('an adapter that returns an ambiguous result is not treated as accepted or retried',async()=>{
 const f=fixture();let sends=0;f.deps.adapterFor=async()=>({changeAndVerify:async()=>{sends++;return {status:'unconfirmed',reason:'timeout',retry:'disabled'}}});
 const app=createAutobidCoreAssembly(f.deps);assert.equal((await app.execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now})).status,'unconfirmed');assert.equal((await app.execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now})).status,'skipped');assert.equal(sends,1);
});
test('intent revoked after final core check cannot cross the adapter write boundary',async()=>{
 const f=fixture();let gets=0,puts=0;
 const fetcher=async(_url,opts)=>{if(opts.method==='PUT')puts++;else gets++;return new Response(JSON.stringify({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:600,useGroupBidAmt:false}}),{status:200,headers:{'content-type':'application/json'}})};
 f.deps.adapterFor=async()=>createNaverProductBidAdapter({enabled:true,apiKey:'synthetic',secretKey:'synthetic',customerId:'123',fetcher,now:()=>now,verifyIntent:async()=>false});
 const r=await createAutobidCoreAssembly(f.deps).execute({ruleId,slotId,ruleVersion:1,expectedSlotMs:now});
 assert.equal(r.status,'unconfirmed');assert.equal(gets,1);assert.equal(puts,0);assert.equal(f.done.status,'unconfirmed');
});
