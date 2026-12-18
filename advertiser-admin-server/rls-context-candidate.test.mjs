import test from 'node:test';
import assert from 'node:assert/strict';
import {withVerifiedRlsSubject} from './rls-context-candidate.mjs';
const subject='11111111-1111-4111-8111-111111111111';
test('rejects untrusted subject and unsafe role identifiers before connection',async()=>{
  let connected=false;
  const pool={connect(){connected=true;throw Error('unexpected');}};
  await assert.rejects(withVerifiedRlsSubject({pool,subject:'not-a-uuid',role:'tenant_reader',work:()=>{}}),/invalid_input/);
  await assert.rejects(withVerifiedRlsSubject({pool,subject,role:'tenant_reader; SELECT 1',work:()=>{}}),/invalid_input/);
  assert.equal(connected,false);
});
test('failed rollback destroys instead of reusing a possibly contaminated connection',async()=>{
  let released;
  const db={async query(sql){if(sql==='ROLLBACK')throw Error('connection_lost');return {rows:[]};},release(error){released=error;}};
  await assert.rejects(withVerifiedRlsSubject({pool:{async connect(){return db;}},subject,role:'tenant_reader',work:()=>{}}));
  assert.equal(released?.message,'transaction_cleanup_failed');
});
