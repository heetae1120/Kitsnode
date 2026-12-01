import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidRetentionMaintenance} from './autobid-retention-maintenance.mjs';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('disabled retention host never connects or schedules',async()=>{
 const host=createAutobidRetentionMaintenance({pool:{connect:()=>{throw Error('must not run');}}});assert.equal(host.start(),false);assert.equal(host.status(),'disabled');await host.stop();
});
test('purge and count-only audit share one transaction and stop drains active work',async()=>{
 let pending,release,hold=false;const queries=[];
 const pool={connect:async()=>({query:async(sql,args)=>{queries.push([sql,args]);if(sql.includes('purge_expired')){if(hold)await new Promise(resolve=>release=resolve);return {rows:[{removed:2}]};}return {rows:[]};},release(){}})};
 const host=createAutobidRetentionMaintenance({enabled:true,pool,setTimer:fn=>(pending=fn,1),clearTimer:()=>{pending=null;}});
 assert.equal(host.start(),true);assert.equal(queries.length,0);hold=true;const fire=pending;pending=null;fire();await flush();let stopped=false;const stop=host.stop().then(()=>{stopped=true;});await flush();assert.equal(stopped,false);assert.equal(host.start(),false);release();await stop;
 assert.equal(host.status(),'stopped');assert.equal(pending,null);assert.equal(queries.at(-1)[0],'COMMIT');assert.deepEqual(JSON.parse(queries.find(([sql])=>sql.startsWith('INSERT'))[1][0]),{event:'retention_purge',removed:2});
});
test('failed audit rolls back purge and stops scheduling',async()=>{
 let pending;const queries=[];
 const host=createAutobidRetentionMaintenance({enabled:true,setTimer:fn=>(pending=fn,1),clearTimer:()=>{},pool:{connect:async()=>({query:async sql=>{queries.push(sql);if(sql.startsWith('INSERT'))throw Error('audit lost');return {rows:[{removed:1}]};},release(){}})}});
 host.start();pending();await flush();assert.equal(queries.at(-1),'ROLLBACK');assert.equal(host.status(),'attention');await host.stop();
});
