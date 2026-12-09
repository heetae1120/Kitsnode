'use strict';
// Isolated Electron smoke: synthetic login, temporary userData and no ad API.
const {app,BrowserWindow,protocol,session,ipcMain,Tray,Menu,nativeImage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const directory=process.env.KITS_BACKGROUND_TEST_ROOT;if(!directory)throw Error('isolated_root_required');
app.setPath('userData',directory);app.setName('Kitsnode isolated background verification');
const handlers=new Map();let answer=0,revoke=0;
if(process.argv.includes('--show-existing')){require('../existing-window-request.cjs').requestExistingWindow(app);}else{
assert.equal(app.requestSingleInstanceLock(),true);
const result={};let showCount=0;
class HiddenWindow{constructor(options){const win=new BrowserWindow(options);win.show=()=>{showCount++;};return win;}static getAllWindows(){return BrowserWindow.getAllWindows();}}
const registration={handle:(name,fn)=>{handlers.set(name,fn);ipcMain.handle(name,fn);},removeHandler:name=>{handlers.delete(name);ipcMain.removeHandler(name);}};
const sessionData={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',token:'synthetic_only',expiresAtMs:Date.now()+3600000};
require('../runtime.cjs').install({app,BrowserWindow:HiddenWindow,protocol,session,ipcMain:registration,Tray,Menu,nativeImage,dialog:{showMessageBox:async()=>({response:answer})}},{isolatedSession:{backgroundControlEnabled:true,operationsSupervisionEnabled:false,serverOrigin:'https://synthetic.invalid',requestOrigin:'https://synthetic.invalid',loginIdentity:{id:'fixture',email:'fixture@example.invalid'},shutdownTimeoutMs:1000,providerFactory:({getCredentials})=>({signIn:async({signal})=>{await getCredentials({signal});return sessionData;},renew:async()=>sessionData,revoke:async()=>{revoke++;return true;}}),transport:async()=>new Response(null,{status:404})}});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 await delay(100);const win=BrowserWindow.getAllWindows()[0];if(win.webContents.isLoading())await new Promise(r=>win.webContents.once('did-finish-load',r));
 const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};
 const logged=await handlers.get('session:login')(event,{loginId:'fixture',password:'synthetic'});assert.equal(logged.status,'authenticated');
 win.close();await delay(100);assert.equal(win.isDestroyed(),false);assert.equal(win.isVisible(),false);assert.equal((await handlers.get('session:status')(event)).status,'authenticated');result.closeKeepsSession=true;result.windowSurvived=true;
 const before=showCount;const {spawn}=require('node:child_process');const child=spawn(process.execPath,[__filename,'--show-existing'],{env:process.env,windowsHide:true,stdio:'ignore'});const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve);});assert.equal(code,0);await delay(100);assert.ok(showCount>before);result.secondInstanceReopensExisting=true;assert.equal(BrowserWindow.getAllWindows().length,1);result.singleWindow=true;
 app.quit();await delay(100);assert.equal(win.isDestroyed(),false);assert.equal((await handlers.get('session:status')(event)).status,'authenticated');result.cancelledQuitKeepsSession=true;
 app.once('will-quit',()=>{result.revokeCount=revoke;fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(result));});answer=1;app.quit();
}).catch(error=>{fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify({failed:true,message:error.message,stack:error.stack}));app.exit(1);});
setTimeout(()=>app.exit(2),12000).unref();

}
