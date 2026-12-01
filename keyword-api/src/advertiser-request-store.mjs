// Unmounted adapter. Its two functions MUST each execute authorization, session,
// connection/delegation, validation, idempotency and the data operation within one DB
// transaction. No caller identity supplied by HTTP JSON is accepted here.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function createAdvertiserRequestStore({enabled=false,readTransaction,saveTransaction}={}){
 if(enabled!==true)return Object.freeze({read:async()=>null,save:async()=>null});
 if(typeof readTransaction!=='function'||typeof saveTransaction!=='function')throw TypeError('invalid_configuration');
 const base=input=>input&&uuid(input.actor?.id)&&uuid(input.actor?.sessionId)&&uuid(input.scopeId);
 return Object.freeze({
  async read(input){if(!base(input))return null;return readTransaction({actorId:input.actor.id,sessionId:input.actor.sessionId,scopeId:input.scopeId});},
  async save(input){if(!base(input)||!uuid(input.operationId)||!uuid(input.generation)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||input.expectedRevision>=Number.MAX_SAFE_INTEGER)return null;return saveTransaction({actorId:input.actor.id,sessionId:input.actor.sessionId,scopeId:input.scopeId,operationId:input.operationId,expectedRevision:input.expectedRevision,generation:input.generation,preferences:input.preferences});}
 });
}
