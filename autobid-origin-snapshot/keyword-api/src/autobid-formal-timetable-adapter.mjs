import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const version=v=>Number.isSafeInteger(v)&&v>=0;
// Fixed target comes from trusted server configuration. No provider/worker is
// available here. The verified DB assignment and configured cap remain final.
export function createFormalTimetableAdapter({enabled=false,ruleId,verifySession,readOperators,serviceClient,testMaxBid=1000}={}) {
 if(enabled!==true)return Object.freeze({read:async()=>({ok:false,reason:'disabled'}),save:async()=>({ok:false,reason:'disabled'})});
 if(!uuid(ruleId)||![verifySession,readOperators].every(f=>typeof f==='function')||typeof serviceClient?.rpc!=='function'||!Number.isSafeInteger(testMaxBid)||testMaxBid<50||testMaxBid>(ruleId==='93e1b8dc-3a45-4bd9-8092-26981bcd0aa5'?5000:1000)||testMaxBid%10)throw TypeError('invalid_configuration');
 async function context(token,inputRule) {
  if(typeof token!=='string'||!token||inputRule!==ruleId)return null;
  const raw=readOperators();if(typeof raw!=='string')return null;
  const operators=raw.split(',').map(x=>x.trim().toLowerCase());
  if(!operators.length||!operators.every(uuid)||new Set(operators).size!==operators.length)return null;
  const actor=await verifySession(token);
  if(!uuid(actor?.id)||!uuid(actor?.sessionId)||!operators.includes(actor.id.toLowerCase())||readOperators()!==raw)return null;
  return {actor,operators,raw};
 }
 async function rpc(c,action,operation=null,revision=null,windows=null){
  const {data,error}=await serviceClient.rpc('kits_autobid_mock_timetable',{p_actor:c.actor.id,p_session:c.actor.sessionId,p_operators:c.operators,p_scope:ruleId,p_action:action,p_operation:operation,p_revision:revision,p_windows:windows});
  if(error||data?.ok!==true||data.mode!=='shadow'||data.execution!=='disabled'||!version(data.revision))return null;
  return data;
 }
 return Object.freeze({
  async read({token,ruleId:requested}={}){try{
   const c=await context(token,requested);if(!c)return {ok:false,reason:'unauthorized'};
   const d=await rpc(c,'load');if(!d||!Number.isSafeInteger(d.maxBid)||d.maxBid<50||d.maxBid>testMaxBid||d.maxBid%10||!Array.isArray(d.windows)||(d.windows.length>0&&!validTimeWindows(d.windows,50,d.maxBid)))return {ok:false,reason:'unavailable'};
   const after=await verifySession(token);if(after?.id!==c.actor.id||after?.sessionId!==c.actor.sessionId||readOperators()!==c.raw)return {ok:false,reason:'unauthorized'};
   const windows=d.windows.map(({day,startMinute,endMinute,pcRank,mobileRank,maxBid})=>({day,startMinute,endMinute,pcRank,mobileRank,maxBid}));
   return {ok:true,mode:'shadow',execution:'disabled',ruleId,revision:d.revision,controlVersion:d.revision,minBid:50,maxBid:d.maxBid,running:false,strategy:windows.length?{version:1,timezone:'Asia/Seoul',windows}:null};
  }catch{return {ok:false,reason:'unavailable'}}},
  async save({token,ruleId:requested,operationId,windows,expectedVersion,expectedControlVersion}={}){try{
   if(!uuid(operationId)||!version(expectedVersion)||expectedControlVersion!==expectedVersion||!validTimeWindows(windows,50,testMaxBid))return {ok:false,reason:'invalid_input'};
   const c=await context(token,requested);if(!c)return {ok:false,reason:'unauthorized'};
   const safe=windows.map(({day,startMinute,endMinute,pcRank,mobileRank,maxBid})=>({day,startMinute,endMinute,pcRank,mobileRank,maxBid}));
   const d=await rpc(c,'save',operationId,expectedVersion,safe);return d?{ok:true,mode:'shadow',execution:'disabled',replayed:d.replayed===true}:{ok:false,reason:'rejected'};
  }catch{return {ok:false,reason:'unavailable'}}},
 });
}
