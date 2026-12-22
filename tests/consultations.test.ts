import test from 'node:test';
import assert from 'node:assert/strict';
import {createConsultationHandler} from '../keyword-api/api/consultations.js';
const env={SUPABASE_URL:'https://test-project.supabase.co',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'server-secret',CONSULTATION_ADMIN_EMAILS:'admin@example.com'};
const url='https://example.com/api/consultations';
const body={store:'',company:'Example',nameRole:'Manager',phone:'010-1234-5678',consent:true};
test('unconfigured intake never claims a successful save',async()=>{const r=await createConsultationHandler()(new Request(url,{method:'POST'}),{});assert.equal(r.status,503);});
test('anonymous and non-admin users cannot read applicants',async()=>{let dbCalls=0;const handle=createConsultationHandler({fetcher:async target=>{if(String(target).includes('/auth/'))return Response.json({email:'other@example.com',email_confirmed_at:'2026-11-02'});dbCalls++;return Response.json([]);}});assert.equal((await handle(new Request(url),env)).status,401);assert.equal((await handle(new Request(url,{headers:{Authorization:'Bearer fake'}}),env)).status,403);assert.equal(dbCalls,0);});
test('confirmed allowlisted admin can read applicants; unconfirmed admin cannot',async()=>{let confirmed=true;const handle=createConsultationHandler({fetcher:async target=>String(target).includes('/auth/')?Response.json({email:'admin@example.com',email_confirmed_at:confirmed?'2026-11-02':null}):Response.json([{id:'test'}])});const request=()=>new Request(url,{headers:{Authorization:'Bearer valid'}});assert.equal((await handle(request(),env)).status,200);confirmed=false;assert.equal((await handle(request(),env)).status,403);});
test('validated consented submissions save only bounded fields and never return the service key',async()=>{let stored:Record<string,unknown>={};const handle=createConsultationHandler({fetcher:async(_target,options)=>{stored=JSON.parse(String(options?.body));return new Response(null,{status:201});}});const r=await handle(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,'test1');assert.equal(r.status,201);assert.equal(stored.company,'Example');assert.ok(stored.id);assert.equal((await r.text()).includes('server-secret'),false);});
test('missing consent, unsafe URL and DB rejection never return success',async()=>{const handle=createConsultationHandler({fetcher:async()=>new Response(null,{status:500})});for(const value of [{...body,consent:false},{...body,store:'javascript:alert(1)'},{...body,phone:'bad'}])assert.equal((await handle(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}),env)).status,400);assert.equal((await handle(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,'test2')).status,502);});
test('survey answers are stored when bounded and rejected when unknown or oversized',async()=>{let stored:Record<string,unknown>={};const handle=createConsultationHandler({fetcher:async(_t,options)=>{stored=JSON.parse(String(options?.body));return new Response(null,{status:201});}});const post=(answers:unknown,ip:string)=>handle(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,answers})}),env,ip);assert.equal((await post({status:'운영 중',pains:['광고를 끄면 떨어진다'],goal:' '},'s1')).status,201);assert.deepEqual(stored.answers,{status:'운영 중',pains:['광고를 끄면 떨어진다']});assert.equal((await post({hack:'x'},'s2')).status,400);assert.equal((await post({goal:'x'.repeat(501)},'s3')).status,400);assert.equal((await post({pains:[1]},'s4')).status,400);await post(undefined,'s5');assert.equal('answers' in stored,false);});

test('brand consultation answers preserve the brand vision and support choices',async()=>{
 let stored:Record<string,unknown>={};const handle=createConsultationHandler({fetcher:async(_t,options)=>{stored=JSON.parse(String(options?.body));return new Response(null,{status:201});}});
 const answers={brandVision:'오래 쓰는 생활용품',audience:'1인 가구',stage:'아이디어',budget:'500만 원 미만',support:['상품 기획','인증·물류'],brandGoal:'첫 고객 100명'};
 const response=await handle(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,answers})}),env,'brand-test');
 assert.equal(response.status,201);assert.deepEqual(stored.answers,answers);
});

test('intake checks table readiness without reading any applicants or returning keys',async()=>{
 const intakeEnv={SUPABASE_URL:env.SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY:'sb_secret_example'};
 let checked=false;
 const handle=createConsultationHandler({fetcher:async(target,options)=>{
   const requestUrl=new URL(String(target));
   assert.equal(requestUrl.pathname,'/rest/v1/consultation_requests');
   assert.equal(requestUrl.searchParams.get('limit'),'0');
   assert.equal(options?.method,'HEAD');
   assert.equal(new Headers(options?.headers).has('authorization'),false);
   checked=true;
   return new Response(null,{status:200});
 }});
 const request=()=>new Request(url+'?mode=health',{headers:{Origin:'https://heetae1120.github.io'}});
 const r=await handle(request(),intakeEnv);
 assert.deepEqual(await r.json(),{ready:true});
 assert.equal(checked,true);
 assert.equal(r.headers.get('access-control-allow-origin'),'https://heetae1120.github.io');
 const failed=createConsultationHandler({fetcher:async()=>new Response(null,{status:404})});
 assert.equal((await failed(request(),intakeEnv)).status,503);
 assert.equal((await handle(new Request(url+'?mode=config'),intakeEnv)).status,403);
 assert.equal((await handle(new Request(url,{headers:{Authorization:'Bearer sample'}}),intakeEnv)).status,403);
});

test('intake works without admin login configuration, rejects punctuation-only contact and outside origins',async()=>{
 const intakeEnv={SUPABASE_URL:env.SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY:'sb_secret_example'};
 let writes=0;
 const handle=createConsultationHandler({fetcher:async(_url,options)=>{
   const headers=new Headers(options?.headers);
   assert.equal(headers.has('authorization'),false);
   assert.equal(headers.get('apikey'),intakeEnv.SUPABASE_SERVICE_ROLE_KEY);
   assert.equal(options?.method,'POST');
   writes++;
   return new Response(null,{status:201});
 }});
 const post=(phone:string,origin='https://heetae1120.github.io')=>handle(new Request(url,{method:'POST',
   headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...body,phone})}),intakeEnv,'intake-test');
 assert.equal((await post('----------')).status,400);
 assert.equal((await post(body.phone,'https://unrelated.example')).status,403);
 const ok=await post(body.phone);
 assert.equal(ok.status,201);
 assert.deepEqual(Object.keys(await ok.json()).sort(),['id','message']);
 assert.equal(writes,1);
});
