import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAutobidOperatorAccountDiscovery} from './autobid-operator-account-discovery.mjs';
import {createAccountResolver} from './naver-account-map.mjs';
const credentials={apiKey:'fixture-key',secretKey:'fixture-secret',principalCustomerId:'101'};
const direct={adAccountNo:202,roleName:'MASTER',adAccount:{no:202,masterCustomerId:303,name:'직접 광고주',deleted:false,disabled:false}};
const manager={managerAccountNo:404,roleName:'MASTER',managerAccount:{no:404,name:'관리',deleted:false,disabled:false}};
const child={adAccountNo:505,customerId:606,adAccountName:'위임 광고주',accountRole:'READ_ONLY'};
const body=(content=[],last=true)=>({content,last});
function fixture({respond, ...options}={}){const calls=[];const discover=createAutobidOperatorAccountDiscovery({enabled:true,getOperatorCredentials:async()=>credentials,now:()=>100,fetcher:async(url,opts)=>{calls.push({url,opts});return respond?respond(url,opts,calls.length):Response.json(body(url.pathname==='/ad-accounts'?[direct]:url.pathname==='/manager-accounts'?[manager]:[child]));},...options});return {discover,calls};}
test('direct and manager child IDs stay separate, GET signing uses central principal only',async()=>{
 const {discover,calls}=fixture();assert.deepEqual(await discover(),{ok:true,items:[{adAccountId:'202',customerId:'303',name:'직접 광고주',role:'MASTER'},{adAccountId:'505',customerId:'606',name:'위임 광고주',role:'READ_ONLY'}],nextCursor:null});
 assert.deepEqual(calls.map(c=>c.url.pathname),['/ad-accounts','/manager-accounts','/manager-accounts/404/child-ad-accounts']);
 for(const {url,opts} of calls){assert.equal(opts.method,'GET');assert.equal(opts.headers['X-Customer'],'101');assert.equal(opts.headers['X-Signature'],createHmac('sha256',credentials.secretKey).update(`100.GET.${url.pathname}`).digest('base64'));assert.equal(opts.redirect,'error');assert.equal(url.searchParams.get('size'),'100');}
});
test('disabled factory and invalid configuration never call provider',async()=>{
 assert.deepEqual(await createAutobidOperatorAccountDiscovery()(),{ok:false,code:'operator_discovery_disabled'});
 for(const principalCustomerId of ['kitsnode','',0,'0','1\n','12345678901234567']){const f=fixture({getOperatorCredentials:async()=>({...credentials,principalCustomerId})});assert.equal((await f.discover()).code,'operator_configuration_required');assert.equal(f.calls.length,0);}
 const f=fixture({getOperatorCredentials:async()=>{throw Error('SECRET');}});assert.deepEqual(await f.discover(),{ok:false,code:'operator_configuration_required'});
});
test('all pages are scanned; disabled/deleted direct accounts and managers excluded',async()=>{
 const f=fixture({respond:url=>Response.json(url.pathname==='/ad-accounts'?(url.searchParams.get('page')==='0'?body([{...direct,adAccount:{...direct.adAccount,disabled:true}}],false):body([{...direct,adAccountNo:203,adAccount:{...direct.adAccount,no:203,deleted:true}}])):body([{...manager,managerAccount:{...manager.managerAccount,deletedAt:'2026-01-01'}}]))});
 assert.deepEqual(await f.discover(),{ok:true,items:[],nextCursor:null});assert.equal(f.calls.length,3);
});
test('fail closed without partial items on malformed, ambiguous or late provider failures',async()=>{
 for(const [reply,code] of [[{content:[],last:'true'},'invalid_response'],[body([direct,direct]),'ambiguous_response'],[body([{...direct,adAccountNo:9007199254740992}]),'invalid_response'],[body([{...direct,adAccount:{...direct.adAccount,no:99}}]),'ambiguous_response'],[body([{...direct,roleName:'unknown'}]),'invalid_response']]){
  const f=fixture({respond:()=>Response.json(reply)});assert.deepEqual(await f.discover(),{ok:false,code});
 }
 for(const status of [401,403,429,500]){const f=fixture({respond:url=>url.pathname==='/ad-accounts'?Response.json(body([direct])):new Response('',{status})});assert.deepEqual(await f.discover(),{ok:false,code:status===429?'rate_limited':status===500?'upstream_error':'access_denied'});}
 const f=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?[direct]:url.pathname==='/manager-accounts'?[manager]:[{...child,adAccountNo:202}]))});assert.deepEqual(await f.discover(),{ok:false,code:'ambiguous_response'});
});
test('page, manager and total request bounds never return an incomplete account set',async()=>{
 const f=fixture({respond:()=>Response.json(body([],false))});assert.deepEqual(await f.discover(),{ok:false,code:'pagination_limit'});assert.equal(f.calls.length,10);
 const managers=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?[]:Array.from({length:21},(_,i)=>({...manager,managerAccountNo:i+1,managerAccount:{no:i+1}}))))});assert.equal((await managers.discover()).code,'pagination_limit');assert.equal(managers.calls.length,2);
});
test('oversized bodies, wrong page metadata, untrusted names and duplicate manager pages fail closed',async()=>{
 for(const reply of [{...body([]),number:9},body([{...direct,adAccount:{...direct.adAccount,name:'bad\nname'}}]),{...body([]),padding:'a'.repeat(262144)}])assert.deepEqual(await fixture({respond:()=>Response.json(reply)}).discover(),{ok:false,code:'invalid_response'});
 const duplicate=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?[]:[manager,manager]))});assert.deepEqual(await duplicate.discover(),{ok:false,code:'ambiguous_response'});
 const failure=fixture({respond:()=>{throw Error('private provider failure');}});assert.deepEqual(await failure.discover(),{ok:false,code:'network_error'});
});
test('cancellation and deadline bound credentials, transport and body even if dependencies ignore signals',async()=>{
 const c=new AbortController();c.abort();const pre=fixture();assert.deepEqual(await pre.discover({signal:c.signal}),{ok:false,code:'cancelled'});assert.equal(pre.calls.length,0);
 const live=new AbortController(), f=fixture({fetcher:()=>new Promise(()=>{})});const pending=f.discover({signal:live.signal});setTimeout(()=>live.abort(),5);assert.deepEqual(await pending,{ok:false,code:'cancelled'});
 for(const options of [{getOperatorCredentials:()=>new Promise(()=>{})},{fetcher:()=>new Promise(()=>{})},{fetcher:async()=>new Response(new ReadableStream({start(){}}))}])assert.deepEqual(await fixture({...options,timeoutMs:10}).discover(),{ok:false,code:'timeout'});
});

test('catalog discovery has no deadline when opted out and still cancels on caller abort',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let finish,seen;
 const f=fixture({timeoutMs:null,respond:async(url,opts)=>{
  seen=opts.signal;
  if(url.pathname==='/ad-accounts')await new Promise(resolve=>{finish=resolve});
  return Response.json(body(url.pathname==='/ad-accounts'?[direct]:[]));
 }});
 const pending=f.discover();await new Promise(resolve=>setImmediate(resolve));
 t.mock.timers.tick(9000);assert.equal(seen.aborted,false);finish();
 assert.equal((await pending).ok,true);
 const c=new AbortController(),waiting=fixture({timeoutMs:null,fetcher:()=>new Promise(()=>{})});
 const cancelled=waiting.discover({signal:c.signal});c.abort();
 assert.deepEqual(await cancelled,{ok:false,code:'cancelled'});
});
test('manager fallback is opt in and preserves successful direct lookup and denial',async()=>{
 let count=0;const fetcher=async url=>{count++;return Response.json(body(url.pathname==='/ad-accounts'?[]:url.pathname==='/manager-accounts'?[manager]:[child]));};
 assert.deepEqual(await createAccountResolver({...credentials,fetcher})('505'),{ok:false,code:'not_accessible'});assert.equal(count,1);
 assert.deepEqual(await createAccountResolver({...credentials,fetcher,includeManagerAccounts:true})('505'),{ok:true,adAccountId:'505',customerId:'606',role:'READ_ONLY'});
 const directResolver=createAccountResolver({...credentials,includeManagerAccounts:true,fetcher:async()=>Response.json(body([direct]))});assert.equal((await directResolver('202')).customerId,'303');
 const denied=createAccountResolver({...credentials,includeManagerAccounts:true,fetcher:async()=>new Response('',{status:403})});assert.deepEqual(await denied('505'),{ok:false,code:'access_denied'});
});
test('shared direct and manager mappings retain first label and least privileged access',async()=>{
 for(const [directRole,childRole,expected] of [['OWNER','MASTER','MASTER'],['MASTER','READ_ONLY','READ_ONLY'],['READ_ONLY','MASTER','READ_ONLY']]){
  const f=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?[{...direct,roleName:directRole}]:url.pathname==='/manager-accounts'?[manager]:[{...child,adAccountNo:202,customerId:303,adAccountName:'different label',accountRole:childRole}]))});
  assert.deepEqual(await f.discover(),{ok:true,items:[{adAccountId:'202',customerId:'303',name:'직접 광고주',role:expected}],nextCursor:null});
 }
});
test('discovery matches HTTP limits of 100 accounts and 100 character names',async()=>{
 const hundred=Array.from({length:100},(_,i)=>({...direct,adAccountNo:i+1,adAccount:{...direct.adAccount,no:i+1,name:'a'.repeat(100)}}));
 const exact=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?hundred:[]))});assert.equal((await exact.discover()).items.length,100);
 const extra=fixture({respond:url=>Response.json(body(url.pathname==='/ad-accounts'?hundred:url.pathname==='/manager-accounts'?[manager]:[child]))});assert.deepEqual(await extra.discover(),{ok:false,code:'pagination_limit'});
 const long=fixture({respond:()=>Response.json(body([{...direct,adAccount:{...direct.adAccount,name:'a'.repeat(101)}}]))});assert.deepEqual(await long.discover(),{ok:false,code:'invalid_response'});
});
