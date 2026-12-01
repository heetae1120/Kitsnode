import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,rm,readFile,writeFile,mkdir,symlink} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createSupervisorFileState} from './autobid-supervisor-file-state.mjs';
const record={version:1,state:'starting',generation:1,restarts:0,updatedAtMs:1000,childMayBeAlive:true,reason:'none'};
async function temporary(t){const directory=await mkdtemp(path.join(os.tmpdir(),'kits-supervisor-state-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-supervisor-state-/);await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});});return directory;}
test('file state requires its exclusive lease, persists exact nonsecret records, and preserves the unresolved flag',async t=>{
 const directory=path.join(await temporary(t),'state'),first=createSupervisorFileState({directory}),second=createSupervisorFileState({directory});
 await assert.rejects(first.statusStore.write(record),/supervisor_state_unavailable/);const release=await first.acquireLease();assert.equal(typeof release,'function');t.after(()=>release().catch(()=>{}));
 assert.equal(await second.acquireLease(),null);assert.equal(await first.statusStore.read(),null);assert.deepEqual(await first.statusStore.write(record),{ok:true});assert.deepEqual(await first.statusStore.read(),record);await release();
 const releaseSecond=await second.acquireLease();t.after(()=>releaseSecond().catch(()=>{}));assert.deepEqual(await second.statusStore.read(),record);await releaseSecond();
 assert.deepEqual(JSON.parse(await readFile(path.join(directory,'supervisor-state.json'),'utf8')),record);
});
test('unexpected status fields and malformed disk state never escape through diagnostics',async t=>{
 const directory=path.join(await temporary(t),'state'),store=createSupervisorFileState({directory}),release=await store.acquireLease();t.after(()=>release().catch(()=>{}));
 await assert.rejects(store.statusStore.write({...record,secret:'DO-NOT-LOG'}),error=>error.message==='supervisor_state_unavailable'&&!error.message.includes('DO-NOT-LOG'));
 await writeFile(path.join(directory,'supervisor-state.json'),JSON.stringify({...record,secret:'DO-NOT-LOG'}));await assert.rejects(store.statusStore.read(),/supervisor_state_unavailable/);
});
test('a crashed process leaves a reservation that cannot be reclaimed by PID or age',async t=>{
 const directory=path.join(await temporary(t),'state'),module=fileURLToPath(new URL('./autobid-supervisor-file-state.mjs',import.meta.url));
 const source="const {createSupervisorFileState}=await import(process.env.KITS_SUPERVISOR_MODULE);const state=createSupervisorFileState({directory:process.env.KITS_SUPERVISOR_DIRECTORY});await state.acquireLease();await state.statusStore.write({version:1,state:'starting',generation:1,restarts:0,updatedAtMs:1,childMayBeAlive:true,reason:'none'});process.exit(0);";
 const result=spawnSync(process.execPath,['--input-type=module','-e',source],{env:{...process.env,KITS_SUPERVISOR_MODULE:pathToFileURL(module).href,KITS_SUPERVISOR_DIRECTORY:directory},encoding:'utf8',windowsHide:true});assert.equal(result.status,0,result.stderr);
 const replacement=createSupervisorFileState({directory});assert.equal(await replacement.acquireLease(),null);assert.equal(JSON.parse(await readFile(path.join(directory,'supervisor-state.json'),'utf8')).childMayBeAlive,true);
});
test('linked state paths and unexpected crash temporary files block acquisition',async t=>{
 const root=await temporary(t),target=path.join(root,'target'),directory=path.join(root,'linked');await mkdir(target);
 try{await symlink(target,directory,process.platform==='win32'?'junction':'dir');}catch(error){if(error.code==='EPERM'){t.skip('symlink permission unavailable');return;}throw error;}
 await assert.rejects(createSupervisorFileState({directory}).acquireLease(),/supervisor_state_unavailable/);
 const other=path.join(root,'other');await mkdir(other);await writeFile(path.join(other,'state-interrupted.tmp'),'nonsecret interrupted status');await assert.rejects(createSupervisorFileState({directory:other}).acquireLease(),/supervisor_state_unavailable/);
});
