import {AsyncLocalStorage} from 'node:async_hooks';import {performance} from 'node:perf_hooks';
const context=new AsyncLocalStorage();
const allowed=new Set(['target_prepare','profile_read','draft_read','control_read','target_read','cross_verify','saved_settings','authorization','budget_refresh','rule_context','rule_prepare','rule_save','rule_approve','provider_observation','cross_db','cohort_verify','cross_group_read']);
export async function timeStartStep(name,work){
 const scope=context.getStore();if(!scope||!allowed.has(name))return work();
 const start=performance.now();try{return await work();}finally{const entry=scope.get(name)??{duration:0,count:0};entry.duration+=performance.now()-start;entry.count++;scope.set(name,entry);}
}
// Numeric timings and fixed names only: no IDs, statements, bodies or credentials.
export function withStartTiming(handler){return request=>context.run(new Map(),async()=>{
 const response=await handler(request),entries=context.getStore();
 if(response instanceof Response&&entries.size){const header=[...entries].map(([name,x])=>`${name};dur=${x.duration.toFixed(1)};desc="calls=${x.count}"`).join(',');response.headers.set('server-timing',header);}
 return response;
});}
