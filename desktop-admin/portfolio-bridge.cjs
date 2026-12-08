'use strict';
const {installProductDataBridge}=require('./product-data-bridge.cjs');
const {installExecutionControlBridge}=require('./execution-control-bridge.cjs');
const {readProductObservation}=require('./product-observation-client.cjs');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
/** Read-only indexed targets and fresh exact-ad observations. Reporting does
 * not walk group catalogs or record catalog verification/proof mutations. */
function installPortfolioBridge(options={}) {
 if(options.enabled!==true)return()=>{};
 const timeoutMs=options.timeoutMs??40000;if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>40000)throw Error('invalid_configuration');
 const handlers=new Map(),ipcMain={handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)};
 const products=installProductDataBridge({...options,ipcMain,catalogTimeoutMs:12000});
 let epoch=0,active=true;const catalogRequests=new Set();
 const cancelCatalogs=()=>{for(const cancel of [...catalogRequests])cancel();};
 const unsubscribe=options.subscribeSession(()=>{epoch++;cancelCatalogs();});
 const invoke=(name,event,input)=>handlers.get(name)(event,input);
 const list=async(event,...args)=>{
  const q=args[0];if(args.length!==1||!q||Object.keys(q).join(',')!=='connectionId'||!uuid(q.connectionId))return {status:'unavailable'};
  const ticket=++epoch;cancelCatalogs();let timer,requestOpen=true;const laneDisposers=[];
  const cancel=()=>{requestOpen=false;for(const dispose of laneDisposers.splice(0))dispose();catalogRequests.delete(cancel);};catalogRequests.add(cancel);
  const current=()=>active&&requestOpen&&ticket===epoch;
  const work=async()=>{
   try{
    const currentSession=await options.getSession();if(!uuid(currentSession?.actorId)||!uuid(currentSession?.sessionId))return {status:'unavailable'};
    const initial={actorId:currentSession.actorId,sessionId:currentSession.sessionId,token:currentSession.token};
    const bound=v=>current()&&v?.status==='ready'&&v.actorId===initial.actorId&&v.sessionId===initial.sessionId&&v.connectionId===q.connectionId;
    const registered=await invoke('product-drafts:list',event,q);if(!bound(registered))throw Error();
    const observations=new Map(),unavailable=new Set(),items=[];let nextObservation=0;
    // Reports must not depend on group-wide list completeness or the ordinary
    // catalog's proof-recording mutation. Observe only registered exact ad IDs;
    // each new request has fresh server-side authority and hierarchy checks.
    await Promise.all(Array.from({length:Math.min(3,registered.items.length)},async()=>{
     const controller=new AbortController();laneDisposers.push(()=>controller.abort());
     while(current()&&nextObservation<registered.items.length){const target=registered.items[nextObservation++];if(!target.campaignId||!target.groupId)continue;
      const result=await readProductObservation({session:{...currentSession},scope:{connectionId:q.connectionId,campaignId:target.campaignId,groupId:target.groupId,productId:target.productId},getSession:options.getSession,transport:options.transport,serverOrigin:options.serverOrigin,requestOrigin:options.requestOrigin,signal:controller.signal,now:options.now??Date.now,timeoutMs:Math.min(25000,timeoutMs)});
      if(!current())throw Error();if(result)observations.set(target.productId,result);
     }
    }));
    // ExecutionControlBridge also cancels the previous request globally. Give
    // status reads their own three local lanes rather than sharing that bridge
    // concurrently or serially spending 10 seconds for every registered item.
    const states=new Map();let nextStatus=0;
    await Promise.all(Array.from({length:Math.min(3,registered.items.length)},async()=>{
     const laneHandlers=new Map(),lane=installExecutionControlBridge({...options,ipcMain:{handle:(name,fn)=>laneHandlers.set(name,fn),removeHandler:name=>laneHandlers.delete(name)},timeoutMs:Math.min(10000,timeoutMs)});laneDisposers.push(lane);
     while(current()&&nextStatus<registered.items.length){const target=registered.items[nextStatus++];try{const result=await laneHandlers.get('execution-control:status')(event,{connectionId:q.connectionId,productId:target.productId});if(!current())throw Error();states.set(target.productId,bound(result)&&result.productId===target.productId?result.state:null);}catch{if(!current())throw Error();states.set(target.productId,null);}}
    }));
    for(const target of registered.items){
     if(!current())throw Error();
     const observation=observations.get(target.productId);
     if(!observation||observation.effectiveBid===null)unavailable.add(target.productId);
     const state=states.get(target.productId)??null;
     if(!state)unavailable.add(target.productId);
     const statuses=[observation?.campaignStatus,observation?.groupStatus,observation?.productStatus];
     const blocked=statuses.some(x=>['PAUSED','DELETED'].includes(x)),eligible=statuses.every(x=>x==='ELIGIBLE');
     const blockedIndex=statuses.findIndex(x=>['PAUSED','DELETED'].includes(x));
     const advertising={state:blocked?'OFF_AIR':eligible?'ON_AIR':'CHECK_REQUIRED',reason:blocked?([observation?.campaignStatusReason,observation?.groupStatusReason,observation?.productStatusReason][blockedIndex]||'PAUSED'):eligible?'ELIGIBLE':'UNVERIFIED',campaignStatus:observation?.campaignStatus??null,groupStatus:observation?.groupStatus??null,adStatus:observation?.productStatus??null,observedAtMs:observation?.observedAtMs??Date.now()};
     items.push({campaignId:target.campaignId??null,groupId:target.groupId??null,advertising,productId:target.productId,name:observation?.productName||target.productId,campaignName:observation?.campaignName||target.campaignId||'확인 불가',groupName:observation?.groupName||target.groupId||'확인 불가',currentBid:observation?.effectiveBid??null,providerStatus:observation?.productStatus??null,draft:target.settings,state});
    }
    if(typeof options.readOperatingSchedules==='function'){
     try{const schedules=await options.readOperatingSchedules(event,{connectionId:q.connectionId,session:{...currentSession},items});if(current()&&schedules instanceof Map)for(const item of items){const schedule=schedules.get(item.productId);if(schedule)item.schedule=schedule;}}catch{/* Unknown schedule remains unknown; it is never inferred from a draft. */}
    }
    const after=await options.getSession();if(!current()||!after||['actorId','sessionId','token'].some(k=>after[k]!==initial[k]))return {status:'unavailable'};
    return {status:'ready',actorId:initial.actorId,sessionId:initial.sessionId,connectionId:q.connectionId,items,unavailableProducts:[...unavailable],coverage:'unverified',observedAtMs:Date.now()};
   }catch{return {status:'unavailable'};}
  };
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>{if(ticket===epoch)epoch++;resolve({status:'unavailable',reason:'timeout'});},timeoutMs);});
  try{return await Promise.race([work(),deadline]);}finally{clearTimeout(timer);cancel();}
 };
 options.ipcMain.handle('portfolio:list',list);
 const dispose=()=>{active=false;epoch++;cancelCatalogs();unsubscribe();products();options.ipcMain.removeHandler('portfolio:list');};
 dispose.read=list;return dispose;
}
module.exports={installPortfolioBridge};
