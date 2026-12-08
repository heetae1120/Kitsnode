import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidIndividualBidSetup} from './autobid-individual-bid-setup.mjs';
function fixture(mode='normal'){
 let pending=[],group=true,bid=50,puts=0,reads=0;const actor={id:'actor',expiresAtMs:Date.now()+60000},context={customerId:'111',groupId:'grp-one'},target={actor,connectionId:'connection',productId:'nad-one',context,settings:{minBid:50,maxBid:10000}};
 const start=createAutobidIndividualBidSetup({readObservation:async()=>{reads++;return {useGroupBid:group,bid:mode==='drift'&&reads>1?100:bid};},journal:async q=>{
  if(q.action==='pending')return pending;
  if(q.action==='begin'){assert.equal(pending.length,0);pending=[{sourceId:q.operationId,expectedBid:q.expectedBid,context}];return pending[0];}
  if(q.action==='verify')return {ok:true};
  if(q.action==='finish'){assert.equal(group,false);assert.equal(bid,q.expectedBid);pending=[];return {ok:true};}
 },getOperatorCredentials:async()=>({apiKey:'SYNTHETIC',secretKey:'SYNTHETIC'}),fetcher:async(url,init)=>{
  puts++;assert.equal(pending.length,1);assert.equal(init.method,'PUT');assert.equal(url.pathname,'/ncc/ads/nad-one');assert.equal(init.headers['X-Customer'],'111');assert.deepEqual(JSON.parse(init.body).adAttr,{bidAmt:50,useGroupBidAmt:false});
  if(mode==='lost')throw Error('PRIVATE');
  group=false;return Response.json({customerId:'111',nccAdId:'nad-one',nccAdgroupId:'grp-one',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:bid,useGroupBidAmt:false}});
 }});
 return {run:extra=>start({...target,...extra}),puts:()=>puts,pending:()=>pending,setIndividual:()=>group=false};
}
test('group inheritance converts once at the effective amount after a durable intent and verified readback',async()=>{const f=fixture();assert.deepEqual(await f.run(),{ok:true});assert.equal(f.puts(),1);assert.equal(f.pending().length,0);assert.deepEqual(await f.run(),{ok:true});assert.equal(f.puts(),1);});
test('an ambiguous mode-change response never causes a second PUT, including a later explicit Start',async()=>{const f=fixture('lost');assert.equal((await f.run()).error,'individual_bid_setup_unconfirmed');assert.equal((await f.run()).error,'individual_bid_setup_unconfirmed');assert.equal(f.puts(),1);f.setIndividual();assert.deepEqual(await f.run(),{ok:true});assert.equal(f.puts(),1);});
test('drift, amount limits and cancellation prevent the mode-change write',async()=>{const drift=fixture('drift');assert.equal((await drift.run()).error,'individual_bid_setup_unconfirmed');assert.equal(drift.puts(),0);const bounds=fixture();assert.equal((await bounds.run({settings:{minBid:100,maxBid:1000}})).error,'current_bid_outside_bounds');assert.equal(bounds.puts(),0);const abort=new AbortController();abort.abort();assert.equal((await fixture().run({signal:abort.signal})).ok,false);});
