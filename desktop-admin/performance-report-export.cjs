'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const unavailable=()=>({status:'unavailable'});
const identity=value=>value===null?null:{dev:value.dev,ino:value.ino,size:value.size,mtimeMs:value.mtimeMs};
const sameFile=(a,b)=>a===null?b===null:b!==null&&['dev','ino','size','mtimeMs'].every(key=>a[key]===b[key]);
/** Native manual export only. No renderer path/HTML is accepted, nothing is
 * opened or delivered. Authorization runs after the dialog and immediately
 * before the flushed temporary artifact becomes the selected file. */
function createNativePerformanceReportExport({enabled=false,dialog,ownerWindow,files=fs}={}){
 if(enabled!==true)return async()=>unavailable();
 if(typeof dialog?.showSaveDialog!=='function'||!ownerWindow||!['lstat','open','rename','unlink'].every(key=>typeof files?.[key]==='function'))throw Error('invalid_configuration');
 return async({html,reportId,authorize}={})=>{
  // Performance charts and account-scoped operations share a bounded 2 MiB artifact.
  if(typeof html!=='string'||Buffer.byteLength(html)>2097152||typeof reportId!=='string'||!/^[a-f0-9]{64}$/.test(reportId)||typeof authorize!=='function')return unavailable();
  let temporary,handle,stage='dialog';
  const failed=(reason,at=stage)=>({status:'unavailable',stage:at,reason});
  try{
   if(ownerWindow.isDestroyed?.())return failed('dialog_unavailable');
   const result=await dialog.showSaveDialog(ownerWindow,{title:'광고 성과 보고서 저장',buttonLabel:'저장',defaultPath:`Kitsnode-performance-${reportId.slice(0,12)}.html`,filters:[{name:'HTML 보고서',extensions:['html']}],properties:['showOverwriteConfirmation','dontAddToRecent']});
   if(result?.canceled===true)return {status:'cancelled'};
   if(result?.canceled!==false||typeof result.filePath!=='string'||!path.isAbsolute(result.filePath)||ownerWindow.isDestroyed?.())return failed('invalid_destination','path');
   stage='path';
   let destination=path.normalize(result.filePath);if(path.extname(destination)==='')destination+='.html';
   if(path.extname(destination).toLowerCase()!=='.html')return failed('invalid_destination');
   const parent=path.dirname(destination),directory=await files.lstat(parent);if(!directory.isDirectory()||directory.isSymbolicLink())return failed('invalid_destination');
   const currentFile=async()=>{try{const value=await files.lstat(destination);if(!value.isFile()||value.isSymbolicLink())throw Error('invalid_file');return identity(value);}catch(error){if(error?.code==='ENOENT')return null;throw error;}};
   const before=await currentFile();
   stage='verify';
   if(await authorize()!==true||ownerWindow.isDestroyed?.())return failed('scope_verification_failed','verify');
   stage='write';
   temporary=path.join(parent,`.kitsnode-report-${randomUUID()}.tmp`);
   handle=await files.open(temporary,'wx',0o600);await handle.writeFile(html,'utf8');await handle.sync();await handle.close();handle=null;
   stage='verify';
   if(await authorize()!==true||ownerWindow.isDestroyed?.())return failed('scope_verification_failed','verify');
   stage='commit';
   if(!sameFile(before,await currentFile()))return failed('destination_changed');
   await files.rename(temporary,destination);temporary=null;
   return {status:'saved'};
  }catch{return failed(({dialog:'dialog_unavailable',path:'invalid_destination',write:'file_write_failed',commit:'file_commit_failed',verify:'scope_verification_failed'})[stage]);}
  finally{if(handle)try{await handle.close();}catch{}if(temporary)try{await files.unlink(temporary);}catch{}}
 };
}
module.exports={createNativePerformanceReportExport};
