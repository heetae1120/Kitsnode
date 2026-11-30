import test from 'node:test';
import assert from 'node:assert/strict';
import {postMemberMock} from '../src/lib/autobid-member-request-candidate.mjs';

const session=(id:string)=>({access_token:`token-${id}`,user:{id}});
const ok=()=>new Response(JSON.stringify({ok:true,mode:'shadow',execution:'disabled'}),{status:200});
const endpoint='https://fixture.invalid/mock';

test('a loaded draft cannot be submitted after switching members',async()=>{
 let calls=0;
 const auth={auth:{getSession:async()=>({data:{session:session('member-b')}})}};
 await assert.rejects(postMemberMock({auth,endpoint,body:{action:'save'},expectedUser:'member-a',fetcher:async()=>{calls++;return ok()}}),/session_changed/);
 assert.equal(calls,0);
});

test('a response from a previous member is discarded after switching accounts',async()=>{
 let reads=0;
 const auth={auth:{getSession:async()=>({data:{session:session(++reads===1?'member-a':'member-b')}})}};
 await assert.rejects(postMemberMock({auth,endpoint,body:{action:'load'},fetcher:async()=>ok()}),/session_changed/);
});

test('requests accept only explicitly disabled shadow responses',async()=>{
 const auth={auth:{getSession:async()=>({data:{session:session('member-a')}})}};
 const result=await postMemberMock({auth,endpoint,body:{action:'load'},fetcher:async()=>ok()});
 assert.equal(result.user,'member-a');
 await assert.rejects(postMemberMock({auth,endpoint,body:{action:'load'},fetcher:async()=>new Response(JSON.stringify({ok:true,mode:'shadow',execution:'enabled'}))}),/invalid_response/);
});
