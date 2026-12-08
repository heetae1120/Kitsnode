'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createNativePerformanceReportExport}=require('../performance-report-export.cjs');
async function temporary(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'kits-report-export-'));t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-report-export-/);await fs.rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});});return directory;}
const assertUnavailable=value=>{assert.equal(value.status,'unavailable');assert.ok(Object.keys(value).every(k=>['status','reason','stage'].includes(k)));};
const reportId='a'.repeat(64),html='<!doctype html><html><body>synthetic report only</body></html>';

test('combined performance and portfolio reports retain a strict 2 MiB UTF-8 export bound',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'large-report.html');let dialogs=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>{dialogs++;return {canceled:false,filePath:destination};}}});
 const bounded='가'.repeat(699050)+'ab';assert.equal(Buffer.byteLength(bounded),2097152);
 assert.deepEqual(await save({html:bounded,reportId,authorize:async()=>true}),{status:'saved'});
 assert.equal(await fs.readFile(destination,'utf8'),bounded);
 assert.deepEqual(await save({html:bounded+'가',reportId,authorize:async()=>true}),{status:'unavailable'});assert.equal(dialogs,1);
});
test('native export uses only the explicit dialog path and authorizes after dialog and before final replacement',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html'),events=[];
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{isDestroyed:()=>false},dialog:{async showSaveDialog(_owner,options){events.push('dialog');assert.equal(options.defaultPath,`Kitsnode-performance-${reportId.slice(0,12)}.html`);return {canceled:false,filePath:destination};}}});
 assert.deepEqual(await save({html,reportId,authorize:async()=>{events.push('authorize');return true;}}),{status:'saved'});assert.deepEqual(events,['dialog','authorize','authorize']);assert.equal(await fs.readFile(destination,'utf8'),html);assert.deepEqual(await fs.readdir(directory),['report.html']);
});
test('cancelled or unauthenticated export creates no file and reveals no path',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html');let checks=0;
 const cancelled=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:true,filePath:destination})}});assert.deepEqual(await cancelled({html,reportId,authorize:async()=>{checks++;return true;}}),{status:'cancelled'});assert.equal(checks,0);
 const denied=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});assertUnavailable(await denied({html,reportId,authorize:async()=>false}));assert.deepEqual(await fs.readdir(directory),[]);
});
test('revocation during temporary writing preserves the selected file and removes its own temporary artifact',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html');await fs.writeFile(destination,'original user content');let checks=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
 assertUnavailable(await save({html,reportId,authorize:async()=>++checks===1}));assert.equal(await fs.readFile(destination,'utf8'),'original user content');assert.deepEqual(await fs.readdir(directory),['report.html']);
});
test('a selected file changed by another process after the dialog is not overwritten',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html');await fs.writeFile(destination,'original');let checks=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})}});
 const result=await save({html,reportId,authorize:async()=>{if(++checks===2)await fs.writeFile(destination,'newly updated user content');return true;}});assertUnavailable(result);assert.equal(await fs.readFile(destination,'utf8'),'newly updated user content');assert.deepEqual(await fs.readdir(directory),['report.html']);
});
test('rename failure preserves the selected file, removes only its temporary artifact, and exposes no raw error',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html');await fs.writeFile(destination,'original user content');let checks=0;
 const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})},files:{...fs,rename:async()=>{throw Error('DO-NOT-LOG PRIVATE PATH '+destination);}}});
 const result=await save({html,reportId,authorize:async()=>{checks++;return true;}});assert.deepEqual(result,{status:'unavailable',stage:'commit',reason:'file_commit_failed'});assert.equal(checks,2);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);assert.equal(await fs.readFile(destination,'utf8'),'original user content');assert.deepEqual(await fs.readdir(directory),['report.html']);
});

test('write failure is a safe actionable enum and never exposes its original path or system error',async t=>{
 const directory=await temporary(t),destination=path.join(directory,'report.html');const save=createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath:destination})},files:{...fs,open:async()=>{throw Error('PRIVATE TOKEN PATH '+destination);}}});const result=await save({html,reportId,authorize:async()=>true});assert.deepEqual(result,{status:'unavailable',stage:'write',reason:'file_write_failed'});assert.doesNotMatch(JSON.stringify(result),/PRIVATE|TOKEN|kits-report-export/);assert.deepEqual(await fs.readdir(directory),[]);
});
test('relative paths, alternate extensions and linked parent directories fail before writing',async t=>{
 const directory=await temporary(t),target=path.join(directory,'target'),linked=path.join(directory,'linked');await fs.mkdir(target);let checks=0;
 const saveTo=filePath=>createNativePerformanceReportExport({enabled:true,ownerWindow:{},dialog:{showSaveDialog:async()=>({canceled:false,filePath})}})({html,reportId,authorize:async()=>{checks++;return true;}});
 for(const value of ['relative.html',path.join(directory,'report.exe')])assertUnavailable(await saveTo(value));
 try{await fs.symlink(target,linked,process.platform==='win32'?'junction':'dir');}catch(error){if(error.code==='EPERM'){t.skip('symlink permission unavailable');return;}throw error;}
 assertUnavailable(await saveTo(path.join(linked,'report.html')));assert.equal(checks,0);assert.deepEqual(await fs.readdir(target),[]);
});
