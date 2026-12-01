'use strict';
// Optional test-only broker. Passwords stay in memory, are consumed once, and
// are never returned to the renderer, persisted, or written to logs. It is not
// a substitute for a trusted local authentication UI or an auth provider.
const valid=c=>c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).length===2&&Object.hasOwn(c,'email')&&Object.hasOwn(c,'password')&&typeof c.email==='string'&&c.email.length<=254&&/^\S+@\S+\.\S+$/.test(c.email)&&typeof c.password==='string'&&c.password.length>0&&c.password.length<=72;
function createCredentialBroker(){
 let current=null,busy=false;
 return Object.freeze({
  async run(input,login){
   if(busy||!valid(input)||typeof login!=='function')return {status:'unavailable'};
   busy=true;current={email:input.email,password:input.password};
   const timer=setTimeout(()=>{current=null},30000);
   try{return await login()}catch{return {status:'unavailable'}}finally{clearTimeout(timer);current=null;busy=false}
  },
  async consume({signal}={}){
   if(signal?.aborted){current=null;return null}
   const value=current;current=null;return value;
  },
 });
}
module.exports={createCredentialBroker};
