import test from 'node:test';
import assert from 'node:assert/strict';
import {createTemporaryCredentialService} from './member-temporary-credential.mjs';
const actorId='master',memberId='customer',email='member@example.invalid',password='Fixture-Password-123!';
const runIssue={actorId,memberId};
function fixture(){
 const database=new Map(),mail=[],writes=[];let at=0,allowed=true,address=email,protectedMember=false,mailOK=true,changeOK=true;
 const service=createTemporaryCredentialService({
  store:{async transact(key,fn){const [next,v]=fn(database.get(key));if(next)database.set(key,next);return v;}},
  now:()=>at,pepper:'25'.repeat(32),authorizeMaster:async id=>id===actorId&&allowed,
  eligibleMember:async id=>({id,verifiedEmail:address,protected:protectedMember}),
  sendCredential:async message=>{mail.push(message);return mailOK;},
  changePassword:async q=>{writes.push(q);return changeOK;},
 });
 return {service,database,mail,writes,tick:n=>{at+=n;},revoke:()=>{allowed=false;},address:v=>{address=v;},protect:()=>{protectedMember=true;},failMail:()=>{mailOK=false;},failWrite:()=>{changeOK=false;}};
}
test('only a master can send to stored address; protected and self targets denied',async()=>{
 const f=fixture();
 assert.deepEqual(await f.service.issue({...runIssue,actorId:'admin'}),{status:'denied'});
 assert.deepEqual(await f.service.issue({...runIssue,memberId:actorId}),{status:'denied'});
 f.protect();assert.equal((await f.service.issue(runIssue)).status,'denied');assert.equal(f.mail.length,0);
});
test('emailed credential is single-use and issues only a password change ticket; no plaintext persists',async()=>{
 const f=fixture(),s=f.service;
 assert.deepEqual(await s.issue({...runIssue,to:'not-member@example.invalid'}),{status:'sent'});
 assert.equal(f.mail[0].to,email);assert.equal(f.writes.length,0);
 const code=f.mail[0].code;assert(!JSON.stringify([...f.database]).includes(code));
 assert.equal((await s.exchange({email:'other@example.invalid',code})).status,'invalid');
 const [r1,r2]=await Promise.all([s.exchange({email,code}),s.exchange({email,code})]);
 assert.deepEqual([r1.status,r2.status].sort(),['invalid','password_change_only']);
 const reset=[r1,r2].find(x=>x.ticket);
 assert.deepEqual(Object.keys(reset).sort(),['status','ticket']);assert(!JSON.stringify([...f.database]).includes(reset.ticket));
 const result=await Promise.all([s.finish({email,ticket:reset.ticket,password}),s.finish({email,ticket:reset.ticket,password})]);
 assert.deepEqual(result.map(x=>x.status).sort(),['changed','invalid']);assert.deepEqual(f.writes,[{memberId,verifiedEmail:email,password}]);
});
test('expiry, maximum failures and resend cooldown are enforced',async()=>{
 const f=fixture(),s=f.service;
 await s.issue(runIssue);const code=f.mail[0].code;
 assert.equal((await s.issue(runIssue)).status,'unavailable');
 for(let i=0;i<5;i++)assert.equal((await s.exchange({email,code:code===('0'.repeat(32))?'1'.repeat(32):'0'.repeat(32)})).status,'invalid');
 assert.equal((await s.exchange({email,code})).status,'invalid');
 f.tick(61_000);await s.issue(runIssue);
 const t=await s.exchange({email,code:f.mail[1].code});f.tick(5*60_000);
 assert.equal((await s.finish({email,ticket:t.ticket,password})).status,'invalid');
 f.tick(10*60_000);assert.equal((await s.exchange({email,code:f.mail[1].code})).status,'invalid');
});
test('mail failure does not change existing password; an address change blocks final mutation',async()=>{
 const f=fixture(),s=f.service;f.failMail();
 assert.equal((await s.issue(runIssue)).status,'unavailable');
 assert.equal((await s.exchange({email,code:f.mail[0].code})).status,'invalid');assert.equal(f.writes.length,0);
 const g=fixture();await g.service.issue(runIssue);const {ticket}=await g.service.exchange({email,code:g.mail[0].code});
 g.address('changed@example.invalid');assert.equal((await g.service.finish({email,ticket,password})).status,'unavailable');assert.equal(g.writes.length,0);
});
test('uncertain password mutation cannot be repeated with a redeemed ticket or new issuance',async()=>{
 const f=fixture(),s=f.service;await s.issue(runIssue);const {ticket}=await s.exchange({email,code:f.mail[0].code});f.failWrite();
 assert.equal((await s.finish({email,ticket,password})).status,'unavailable');
 assert.equal((await s.finish({email,ticket,password})).status,'invalid');f.tick(61_000);
 assert.equal((await s.issue(runIssue)).status,'unavailable');assert.equal(f.writes.length,1);
});
