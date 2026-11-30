import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTemporaryCredentialService} from './member-temporary-credential.mjs';
import {createD1TemporaryCredentialStore,temporaryCredentialSchema} from './member-temporary-credential-store.mjs';
test('persistent CAS cannot redeem or finalize a reset twice across separate workers',async()=>{
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(temporaryCredentialSchema);
 const db={prepare(sql){return {bind(...args){return {
  async first(){return sqlite.prepare(sql).get(...args)??null;},
  async run(){return {meta:sqlite.prepare(sql).run(...args)};}
 };}};}};
 const mails=[],updates=[],email='fixture@example.invalid';
 const setup=()=>createTemporaryCredentialService({store:createD1TemporaryCredentialStore(db),pepper:'98'.repeat(32),
  authorizeMaster:async id=>id==='test-master',eligibleMember:async id=>({id,verifiedEmail:email,protected:false}),
  sendCredential:async m=>{mails.push(m);return true;},changePassword:async op=>{updates.push(op);return true;}});
 const one=setup(),two=setup();
 assert.deepEqual((await Promise.all([one.issue({actorId:'test-master',memberId:'test-member'}),two.issue({actorId:'test-master',memberId:'test-member'})])).map(x=>x.status).sort(),['sent','unavailable']);
 const [a,b]=await Promise.all([one.exchange({email,code:mails[0].code}),two.exchange({email,code:mails[0].code})]);
 assert.deepEqual([a.status,b.status].sort(),['invalid','password_change_only']);
 const request={email,ticket:a.ticket??b.ticket,password:'Fixture-Password-123'};
 assert.deepEqual((await Promise.all([setup().finish(request),setup().finish(request)])).map(x=>x.status).sort(),['changed','invalid']);
 assert.equal(updates.length,1);
 const record=Object.values(sqlite.prepare('SELECT key_hash,state_json FROM kitsnode_member_reset_challenges').get()).join(' ');
 for(const raw of [email,mails[0].code,request.ticket,request.password])assert(!record.includes(raw));
 sqlite.close();
});
