'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('schedule preload exposes only only status and cancellation over fixed channels',async()=>{
 const exposed=new Map(),calls=[],result={status:'ready'};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../session-preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return {contextBridge:{exposeInMainWorld:(name,value)=>exposed.set(name,value)},ipcRenderer:{invoke:async(...args)=>{calls.push(args);return result;}}};}});
 const api=exposed.get('advertisingSchedule');assert.ok(Object.isFrozen(api));assert.deepEqual(Object.keys(api),['status','cancel']);assert.equal(calls.length,0);const scope={connectionId:'synthetic',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:'profile-one'};assert.equal(await api.status(scope),result);assert.equal(await api.cancel(scope),result);assert.deepEqual(calls,[['advertising-schedule:status',scope],['advertising-schedule:cancel',scope]]);assert.equal(api.start,undefined);assert.equal(api.arm,undefined);
});
