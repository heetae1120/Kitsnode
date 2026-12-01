// Unmounted review-only adapter. The caller owns the trusted DB/session boundary.
// Never accept an operator list or actor identity from request JSON.
export function createAutobidCoreStore({enabled=false,operators,readDashboard,saveRule,startRule,stopRule}={}){
 if(enabled!==true)return Object.freeze({view:async()=>null,save:async()=>null,start:async()=>null,stop:async()=>null});
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
 if(!Array.isArray(operators)||!operators.every(uuid)||typeof readDashboard!=='function'||(saveRule!==undefined&&typeof saveRule!=='function')||(startRule!==undefined&&typeof startRule!=='function')||(stopRule!==undefined&&typeof stopRule!=='function'))throw Error('invalid_configuration');
 const registry=Object.freeze([...operators]);
 const call=async(fn,input)=>{
  if(!fn||!uuid(input?.actor?.id)||!uuid(input?.actor?.sessionId)||!uuid(input?.productId))return null;
  return await fn({...input,actor:{id:input.actor.id,sessionId:input.actor.sessionId},operators:[...registry]});
 };
 return Object.freeze({view:input=>call(readDashboard,input),save:input=>call(saveRule,input),start:input=>call(startRule,input),stop:input=>call(stopRule,input)});
}
