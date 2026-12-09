'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
test('real Electron keeps synthetic login on close, owns one tray runtime, and revokes only after confirmed full quit',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-background-electron-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const executable=require('electron'),env={...process.env,KITS_BACKGROUND_TEST_ROOT:directory};delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(executable,[path.join(__dirname,'background-electron-fixture.cjs')],{env,windowsHide:true,stdio:['ignore','ignore','pipe']});let errors='';child.stderr.on('data',b=>{errors+=b.toString();});
 const exit=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});assert.equal(exit,0,errors.slice(-1200)+await fs.readFile(path.join(directory,'result.json'),'utf8').catch(()=>''));
 const result=JSON.parse(await fs.readFile(path.join(directory,'result.json'),'utf8'));assert.deepEqual(result,{closeKeepsSession:true,windowSurvived:true,secondInstanceReopensExisting:true,singleWindow:true,cancelledQuitKeepsSession:true,revokeCount:1});
});
