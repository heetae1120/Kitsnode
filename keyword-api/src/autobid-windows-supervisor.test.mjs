import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import {createWindowsAdminSupervisor,validSupervisorRecord} from './autobid-windows-supervisor.mjs';
const health={ok:true,mode:'configuration_only',executionEnabled:false};
const settle=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
function fixture(options={}){
 let current=1000,id=0,leased=false,released=0,record=options.previous??null,spawned=0,probes=0;
 const timers=new Map(),writes=[],children=[],invocations=[];
 const now=()=>current;
 const setTimer=(callback,delay)=>{const token=++id;timers.set(token,{callback,due:current+delay,delay});return token;};
 const clearTimer=token=>timers.delete(token);
 const child=()=>{const value=new EventEmitter();value.closed=false;value.kills=[];value.kill=signal=>{value.kills.push(signal);if(!options.noCloseOnKill)queueMicrotask(()=>value.exit());return true;};value.exit=()=>{if(value.closed)return;value.closed=true;value.emit('close',1,null);};return value;};
 const core=createWindowsAdminSupervisor({enabled:true,command:path.join(process.cwd(),'node.exe'),env:{KITS_AUTOBID_DATABASE_URL:'DO-NOT-LOG',NODE_TLS_REJECT_UNAUTHORIZED:'0',KITS_ADMIN_RETENTION_ENABLED:'true'},now,setTimer,clearTimer,
  acquireLease:async()=>{if(options.locked||leased)return null;leased=true;return async()=>{released++;leased=false;};},
  statusStore:{read:async()=>record,write:async value=>{assert.equal(validSupervisorRecord(value),true);if(options.failWrite?.(value))throw Error('DO-NOT-LOG postgresql://secret');record={...value};writes.push(record);return {ok:true};}},
  probeHealth:async input=>{probes++;if(options.probe)return options.probe({input,children,probes});return children.some(item=>!item.closed)?health:{status:'absent'};},
  spawnProcess:(command,args,spawnOptions)=>{assert.equal(writes.at(-1).state,'starting');assert.equal(writes.at(-1).childMayBeAlive,true);spawned++;invocations.push({command,args,spawnOptions});if(options.throwSpawn)throw Error('DO-NOT-LOG');const value=child();children.push(value);return value;},
  ...(options.core||{}),
 });
 return {core,timers,writes,children,invocations,get spawned(){return spawned},get probes(){return probes},get released(){return released},get leased(){return leased},get record(){return record},
  async advance(ms){const target=current+ms;for(let iterations=0;iterations<1000;iterations++){const next=[...timers.entries()].filter(([,timer])=>timer.due<=target).sort((a,b)=>a[1].due-b[1].due)[0];if(!next)break;timers.delete(next[0]);current=next[1].due;next[1].callback();await settle();}current=target;await settle();},
 };
}

test('disabled supervisor performs no lease, status, spawn or probe work',async()=>{
 const core=createWindowsAdminSupervisor();assert.deepEqual(await core.start(),{ok:false,state:'disabled'});assert.deepEqual(await core.stop(),{ok:true,state:'disabled'});
});
test('supervisor flushes startup status before one fixed configuration-only child and drains manual stop',async()=>{
 const f=fixture();assert.equal((await f.core.start()).state,'checking');assert.equal(f.spawned,1);await f.advance(1000);assert.equal(f.core.status().state,'running');
 const launch=f.invocations[0];assert.equal(launch.args.length,1);assert.equal(path.basename(launch.args[0]),'admin-server.mjs');assert.equal(launch.spawnOptions.shell,false);assert.equal(launch.spawnOptions.stdio,'ignore');assert.equal(launch.spawnOptions.env.KITS_ADMIN_SERVER_ENABLED,'configuration_only');assert.equal(launch.spawnOptions.env.KITS_ADMIN_RETENTION_ENABLED,'false');assert.equal(Object.hasOwn(launch.spawnOptions.env,'NODE_TLS_REJECT_UNAUTHORIZED'),false);
 assert.equal(JSON.stringify(f.writes).includes('DO-NOT-LOG'),false);const stopped=await f.core.stop();assert.equal(stopped.ok,true);assert.equal(f.children[0].closed,true);assert.equal(f.timers.size,0);assert.equal(f.released,1);assert.equal(f.record.childMayBeAlive,false);
});
test('exclusive lease and unresolved prior child records prevent competing process launches',async()=>{
 const locked=fixture({locked:true});assert.equal((await locked.core.start()).reason,'supervisor_locked');assert.equal(locked.spawned,0);assert.equal(locked.writes.length,0);
 const prior={version:1,state:'running',generation:2,restarts:0,updatedAtMs:900,childMayBeAlive:true,reason:'none'};
 const unresolved=fixture({previous:prior});assert.equal((await unresolved.core.start()).reason,'previous_child_unconfirmed');assert.equal(unresolved.spawned,0);assert.equal(unresolved.record.childMayBeAlive,true);assert.equal((await unresolved.core.stop()).ok,false);
});
test('known loopback health conflict never spawns or terminates the other server',async()=>{
 const f=fixture({probe:async()=>health});assert.equal((await f.core.start()).reason,'health_conflict');assert.equal(f.spawned,0);assert.equal(f.released,1);
});
test('malformed prior process status never becomes proof that no child remains',async()=>{
 const f=fixture({previous:{version:1,state:'running',generation:2,restarts:0,updatedAtMs:900,childMayBeAlive:false,reason:'none'}});assert.equal((await f.core.start()).reason,'status_unavailable');assert.equal(f.spawned,0);assert.equal(f.record.childMayBeAlive,true);assert.equal((await f.core.stop()).ok,false);
});
test('spawn outcome uncertainty and failed post-spawn status writes fail closed',async()=>{
 const unknown=fixture({throwSpawn:true});assert.equal((await unknown.core.start()).reason,'spawn_outcome_unconfirmed');assert.equal(unknown.record.childMayBeAlive,true);await unknown.advance(30000);assert.equal(unknown.spawned,1);assert.equal((await unknown.core.stop()).ok,false);
 const failed=fixture({failWrite:value=>value.state==='checking'});assert.equal((await failed.core.start()).reason,'status_unavailable');assert.equal(failed.children[0].closed,true);assert.equal(failed.released,1);assert.equal(failed.record.childMayBeAlive,false);
});
test('startup/readiness exit does not create a restart storm',async()=>{
 const f=fixture();await f.core.start();f.children[0].exit();await settle();assert.equal(f.core.status().reason,'startup_failed');await f.advance(30000);assert.equal(f.spawned,1);assert.equal(f.timers.size,0);
});
test('healthy crash restarts use bounded backoff and stop at the fourth failure',async()=>{
 const f=fixture();await f.core.start();
 for(let restart=1;restart<=3;restart++){await f.advance(1000);assert.equal(f.core.status().state,'running');f.children.at(-1).exit();await settle();assert.equal(f.core.status().state,'backoff');assert.equal(f.core.status().restarts,restart);const delay=1000*2**(restart-1);await f.advance(delay-1);assert.equal(f.spawned,restart);await f.advance(1);assert.equal(f.spawned,restart+1);}
 await f.advance(1000);f.children.at(-1).exit();await settle();assert.equal(f.core.status().reason,'restart_limit');await f.advance(30000);assert.equal(f.spawned,4);assert.equal(f.released,1);
});
test('manual stop wins a queued restart and ignores stale timer callbacks',async()=>{
 const f=fixture();await f.core.start();await f.advance(1000);f.children[0].exit();await settle();const stale=[...f.timers.values()][0].callback;assert.equal(f.core.status().state,'backoff');await f.core.stop();stale();await f.advance(10000);assert.equal(f.spawned,1);assert.equal(f.core.status().state,'stopped');
});
test('restart budget resets only after a stable healthy period',async()=>{
 const f=fixture({core:{stableMs:3000}});await f.core.start();await f.advance(1000);f.children[0].exit();await settle();await f.advance(1000);assert.equal(f.core.status().restarts,1);await f.advance(1000);assert.equal(f.core.status().restarts,1);await f.advance(3000);assert.equal(f.core.status().restarts,0);await f.core.stop();
});
test('stop cancels an unresolved startup probe and a late result cannot spawn a child',async()=>{
 let resolve;const f=fixture({probe:()=>new Promise(done=>resolve=done)});const starting=f.core.start();await settle();const stopping=f.core.stop();await Promise.all([starting,stopping]);resolve({status:'absent'});await settle();assert.equal(f.spawned,0);assert.equal(f.core.status().state,'stopped');assert.equal(f.released,1);
});
test('overlapping monitor callbacks coalesce and a health timeout stops only the owned child',async()=>{
 let resolve;const f=fixture({probe:({children})=>children.length?new Promise(done=>resolve=done):{status:'absent'}});await f.core.start();const callback=[...f.timers.values()][0].callback;await f.advance(1000);callback();callback();await settle();assert.equal(f.probes,2);await f.advance(3000);assert.equal(f.core.status().reason,'health_timeout');assert.equal(f.children[0].closed,true);resolve(health);await settle();assert.equal(f.spawned,1);assert.equal(f.released,1);
});
test('unconfirmed manual stop retains the lease until the exact owned child closes',async()=>{
 const f=fixture({noCloseOnKill:true});await f.core.start();const stopping=f.core.stop();await settle();await f.advance(5000);assert.equal((await stopping).ok,false);assert.equal(f.core.status().childMayBeAlive,true);assert.equal(f.leased,true);f.children[0].exit();await settle();assert.equal(f.core.status().state,'stopped');assert.equal(f.leased,false);assert.equal((await f.core.stop()).ok,true);
});
