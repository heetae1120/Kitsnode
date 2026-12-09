'use strict';
const electron = require('electron');
if(process.argv.includes('--show-existing')){
 require('./existing-window-request.cjs').requestExistingWindow(electron.app);
}else if(process.env.KITS_ADMIN_SESSION_RECOVERY!==undefined){
 void require('./session-recovery-entry.cjs').runSessionRecovery({app:electron.app});
}else{
const { install } = require('./runtime.cjs');
const {createConfiguredDesktopSession}=require('./configured-main.cjs');
let isolatedSession;
try{
 isolatedSession=createConfiguredDesktopSession({app:electron.app,configPath:process.env.KITS_ADMIN_CONFIG,transport:globalThis.fetch});
 install(electron,isolatedSession?{isolatedSession}:{});
}catch{
 try{isolatedSession?.journal?.close()}catch{}
 console.error('관리자 프로그램 설정 또는 세션 복구 상태를 확인할 수 없습니다.');
 electron.app.quit();
}
}
