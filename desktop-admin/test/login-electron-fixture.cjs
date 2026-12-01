'use strict';
// Synthetic process. Never packaged, no live network or credentials.
const electron=require('electron');const {install}=require('../runtime.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const providerFactory=({getCredentials})=>({
 async signIn({signal}){const c=await getCredentials({signal});if(!c)return {status:'rejected'};if(c.email==='slow@example.com')await new Promise(r=>setTimeout(r,500));if(c.password!=='valid-fixture')return {status:'rejected'};return {actorId:c.email==='b@example.com'?'33333333-3333-4333-8333-333333333333':actorId,sessionId,token:'secret.fixture',expiresAtMs:Date.now()+60000}},
 async renew(){throw Error('not configured')},async revoke(){return true},
});
install(electron,{isolatedSession:{providerFactory,transport:async()=>{throw Error('network prohibited')}}});
