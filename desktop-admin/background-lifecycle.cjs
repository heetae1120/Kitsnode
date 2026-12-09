'use strict';
// Closing the window preserves the existing authenticated runtime. It does not
// restore passwords, create a second executor or resume a manually stopped ad.
function installBackgroundLifecycle({app,win,Tray,Menu,nativeImage,dialog}={}){
 if(!app||!win||typeof Tray!=='function'||typeof Menu?.buildFromTemplate!=='function'||typeof nativeImage?.createFromBuffer!=='function'||typeof dialog?.showMessageBox!=='function')throw Error('background_unavailable');
 let approved=false,asking=false,disposed=false;
 const icon=nativeImage.createFromBuffer(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAgUlEQVR4nO3WwQ2AIBBEUbqwE7ux/zI0HrgYDS5/ZCTZTfZI5gU2QFnWbXd2SUACvg44CwGuFQ23ACJr5IC7GgaIhssAT/XmuDCAhCMADUYAVXgXQBUsA5BwBKDB8++AbQbUxzLnPaAc0vnfghZkKKAH8f8fEWk7oCKsgFYnwA44AGJ1S3t/3RlOAAAAAElFTkSuQmCC','base64'));
 if(typeof icon.isEmpty==='function'&&icon.isEmpty())throw Error('background_icon_unavailable');
 const tray=new Tray(icon);
 const show=()=>{if(disposed||win.isDestroyed())return;if(win.isMinimized?.())win.restore();win.show();win.focus();};
 const requestQuit=async()=>{
  if(asking||approved||disposed)return;asking=true;
  try{show();const result=await dialog.showMessageBox(win,{type:'warning',title:'키츠노드 완전 종료',message:'프로그램을 완전히 종료할까요?',detail:'완전 종료하면 자동입찰과 예약 광고 ON/OFF가 중단됩니다. 이미 켜진 광고는 네이버에서 계속 집행될 수 있습니다. 창만 닫으면 백그라운드에서 운영을 유지합니다.',buttons:['백그라운드 유지','완전 종료'],defaultId:0,cancelId:0,noLink:true});if(result?.response===1){approved=true;app.quit();}}
  finally{asking=false;}
 };
 tray.setToolTip('키츠노드 · 백그라운드 운영 중 · PC 실행 필요');
 tray.setContextMenu(Menu.buildFromTemplate([{label:'프로그램 열기',click:show},{type:'separator'},{label:'완전 종료 (예약 ON/OFF 중단)',click:()=>void requestQuit()}]));
 tray.on('double-click',show);
 const close=event=>{if(approved||disposed)return;event.preventDefault();win.hide();};
 win.on('close',close);
 // A second shortcut launch must reopen this exact window, not create another
 // host or acquire a second session. OS session end is never blocked by a modal.
 const sessionEnd=()=>{approved=true;};win.on('query-session-end',sessionEnd);
 app.on('second-instance',show);
 return {show,interceptQuit(event){if(approved||disposed)return false;event.preventDefault();void requestQuit();return true;},dispose(){if(disposed)return;disposed=true;win.removeListener('close',close);win.removeListener('query-session-end',sessionEnd);app.removeListener('second-instance',show);tray.destroy();}};
}
module.exports={installBackgroundLifecycle};
