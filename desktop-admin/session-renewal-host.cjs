'use strict';
/** Main-only timer: refresh tokens never cross IPC or persist to disk. */
function createSessionRenewalHost({getSession,refreshSession,now=Date.now,setTimeoutFn=setTimeout,clearTimeoutFn=clearTimeout}={}){
 if(![getSession,refreshSession,now,setTimeoutFn,clearTimeoutFn].every(value=>typeof value==='function'))throw Error('invalid_configuration');
 let active=false,timer=null,busy=false,generation=0,lastNow=-1;
 const schedule=()=>{if(active&&timer===null){timer=setTimeoutFn(()=>{timer=null;void tick()},30000);timer?.unref?.()}};
 async function tick(){
  if(!active)return;if(busy){schedule();return}busy=true;const ticket=generation;
  try{
   const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastNow)return;lastNow=t;
   const session=getSession();if(!active||ticket!==generation)return;
   // A sleep may cross expiry. Lifecycle may renew only its own explicitly
   // expired credential; unknown/clock-quarantined credentials stay blocked.
   if(!session||Number.isSafeInteger(session.expiresAtMs)&&session.expiresAtMs-t<=120000)await refreshSession();
  }catch{}finally{busy=false;if(ticket===generation)schedule()}
 }
 return Object.freeze({start(){if(active)return false;active=true;generation++;schedule();return true},stop(){if(!active)return;active=false;generation++;if(timer!==null)clearTimeoutFn(timer);timer=null},tick});
}
module.exports={createSessionRenewalHost};
