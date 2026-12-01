import test from 'node:test';
import assert from 'node:assert/strict';
import {purgePerformanceHistory,runPerformanceHistoryMaintenance} from '../../scripts/purge-performance-history.mjs';

test('history cleanup stays disabled without explicit intent and never constructs a pool',async()=>{
 assert.deepEqual(await runPerformanceHistoryMaintenance({env:{},createPool:()=>{throw Error('must not connect');}}),{ok:false,phase:'disabled'});
});
test('history cleanup preview rolls back and unauthorized roles never call purge',async()=>{
 for(const capable of [false,true]){
  const calls=[],db={query:async sql=>{calls.push(sql);if(sql.includes('pg_has_role'))return {rows:[{ok:capable}]};if(sql.includes('count(*)'))return {rows:[{due:'1001'}]};return {rows:[]};},release(){calls.push('release');}};
  const value=await purgePerformanceHistory({pool:{connect:async()=>db}});
  assert.deepEqual(value,capable?{ok:true,phase:'preview',due:1000,more:true}:{ok:false,phase:'blocked'});
  assert.equal(calls.includes('ROLLBACK'),true);assert.equal(calls.some(sql=>sql.includes('purge_performance_history(1000)')),false);
 }
});
test('uncertain cleanup commit is pending and its connection is discarded without retry',async()=>{
 const calls=[],db={query:async sql=>{calls.push(sql);if(sql.includes('pg_has_role'))return {rows:[{ok:true}]};if(sql.includes('purge_performance_history(1000)'))return {rows:[{removed:1}]};if(sql==='COMMIT')throw Error('PRIVATE password');return {rows:[]};},release(error){calls.push(error?'discard':'release');}};
 assert.deepEqual(await purgePerformanceHistory({pool:{connect:async()=>db},apply:true}),{ok:false,phase:'commit_pending'});
 assert.equal(calls.filter(sql=>sql==='COMMIT').length,1);assert.equal(calls.includes('ROLLBACK'),false);assert.equal(calls.at(-1),'discard');
});
