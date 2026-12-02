'use strict';
// Passwords remain in memory and are consumed once. Only trusted main-process
// configuration may map a program login ID to its Auth email address.
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)&&Object.getOwnPropertyDescriptor(x,k)?.value!==undefined);
const email=x=>typeof x==='string'&&x.length<=254&&/^\S+@\S+\.\S+$/.test(x);
const loginId=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(x);
function createCredentialBroker({loginIdentity}={}){
 if(loginIdentity!==undefined&&(!exact(loginIdentity,['id','email'])||!loginId(loginIdentity.id)||!email(loginIdentity.email)))throw Error('invalid_configuration');
 const mapping=loginIdentity?Object.freeze({id:loginIdentity.id,email:loginIdentity.email}):null;
 let current=null,busy=false;
 return Object.freeze({
  async run(input,login){
   if(busy||typeof login!=='function'||!(exact(input,['email','password'])||exact(input,['loginId','password']))||typeof input.password!=='string'||input.password.length<1||input.password.length>72)return {status:'unavailable'};
   const identity=Object.hasOwn(input,'loginId')?input.loginId:input.email;
   if(Object.hasOwn(input,'email')&&!email(identity))return {status:'unavailable'};
   if(typeof identity!=='string'||identity.length>254||(!email(identity)&&!loginId(identity)))return {status:'unavailable'};
   const address=mapping?(identity===mapping.id||identity===mapping.email?mapping.email:null):email(identity)?identity:null;
   if(!address)return {status:'rejected'};
   busy=true;current={email:address,password:input.password};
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
