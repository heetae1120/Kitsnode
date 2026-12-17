'use strict';
// Renderer receives four narrowly scoped functions. Login credentials are
// accepted only for an explicitly injected test-only broker. Every invocation must be
// from the exact trusted window's main frame; session tokens stay in main.
const INDEX='kitsadmin://ui/index.html';
function installSessionIpc({enabled=false,ipcMain,webContents,lifecycle,loginWithCredentials}={}){
 if(enabled!==true)return ()=>{};
 if(!ipcMain||typeof ipcMain.handle!=='function'||typeof ipcMain.removeHandler!=='function'||!webContents||!['status','login','refresh','logout'].every(k=>typeof lifecycle?.[k]==='function')||(loginWithCredentials!==undefined&&typeof loginWithCredentials!=='function'))throw Error('invalid_configuration');
 let active=true;const channels=[];
 try {
  for(const action of ['status','login','refresh','logout',...(typeof lifecycle.recoveryStatus==='function'?['recovery']:[])]){
   const channel=`session:${action}`;
   ipcMain.handle(channel,async(event,...args)=>{
    if(!active||((action==='login'&&loginWithCredentials)?args.length!==1:args.length!==0)||event?.sender!==webContents||event.senderFrame!==webContents.mainFrame||event.senderFrame?.url!==INDEX||webContents.isDestroyed())return {status:'unavailable'};
    try{
     if(action==='recovery'&&typeof lifecycle.reconcileRecovery==='function')await lifecycle.reconcileRecovery();
     const result=await (action==='login'&&loginWithCredentials?loginWithCredentials(args[0]):action==='recovery'?lifecycle.recoveryStatus():lifecycle[action]());
     if(!active||event.sender!==webContents||event.senderFrame!==webContents.mainFrame||event.senderFrame?.url!==INDEX||webContents.isDestroyed())return {status:'unavailable'};
     // Do not forward arbitrary properties from the provider or lifecycle.
     if(action==='recovery')return result?.status==='not_required'?{status:'not_required'}:result?.status==='recovery_required'&&['session_confirmation_required','issuance_unknown'].includes(result.reason)?{status:'recovery_required',reason:result.reason}:{status:'unavailable'};
     if(action==='status'&&result?.status==='refreshing'){const current=lifecycle.status();return current.status==='refreshing'&&current.actorId===result.actorId&&current.sessionId===result.sessionId?{status:'refreshing',actorId:result.actorId,sessionId:result.sessionId}:{status:'unavailable'}}
     if(action==='login'&&result?.status==='rejected'&&lifecycle.status().status==='signed_out')return {status:'rejected'};
     if(result?.status==='authenticated'&&typeof result.actorId==='string'&&typeof result.sessionId==='string'){const current=lifecycle.status();if(current.status!=='authenticated'||current.actorId!==result.actorId||current.sessionId!==result.sessionId)return {status:'unavailable'};return {status:'authenticated',actorId:result.actorId,sessionId:result.sessionId};}
     if(result?.status==='signed_out'){if(lifecycle.status().status!=='signed_out')return {status:'unavailable'};return action==='logout'&&['confirmed','unconfirmed','not_requested'].includes(result.revocation)?{status:'signed_out',revocation:result.revocation}:{status:'signed_out'};}
     return {status:'unavailable'};
    }catch{return {status:'unavailable'}}
   });
   channels.push(channel);
  }
 }catch(error){active=false;for(const c of channels)ipcMain.removeHandler(c);throw error}
 return ()=>{if(!active)return;active=false;for(const c of channels)ipcMain.removeHandler(c)};
}
module.exports={installSessionIpc};
