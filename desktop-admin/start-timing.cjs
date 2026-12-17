'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{performance}=require('node:perf_hooks');
const routes={
 '/api/autobid-cross-exclusions':['preview','prepare','confirm','apply','read','inspect'],
 '/api/autobid-advertising-profiles':['overview','list','read','select','save'],
 '/api/autobid-profile-preflight':['check'],
 '/api/autobid-profile-execution':['start','resume'],
 '/api/autobid-group-advertising':['read','update_on','update_off'],
 '/api/autobid-campaign-advertising':['read','update_on','update_off'],
 '/api/admin/execution-control':['status','stop','start','start_saved'],
 '/api/admin/rule-preparation':['context','prepare','save','approve'],
 '/api/autobid-target-refresh':['refresh']
};
const stages=new Set(['target_prepare','profile_read','draft_read','control_read','target_read','cross_verify','saved_settings','authorization','budget_refresh','rule_context','rule_prepare','rule_save','rule_approve','provider_observation','cross_db','cohort_verify','cross_group_read']);
function descriptor(url,options){try{const u=new URL(url);if(u.search||!routes[u.pathname]||options.method!=='POST')return null;let body=JSON.parse(options.body),action=u.pathname.endsWith('preflight')?'check':u.pathname.endsWith('target-refresh')?'refresh':body.action;if(action==='update')action=body.enabled===true?'update_on':body.enabled===false?'update_off':'';return routes[u.pathname].includes(action)?{route:u.pathname,action}:null;}catch{return null;}}
function serverTimes(header){const result=[];for(const part of String(header??'').slice(0,4096).split(',')){const m=/^\s*([a-z_]+);dur=([0-9.]+);desc="calls=([0-9]+)"\s*$/.exec(part);if(m&&stages.has(m[1])&&Number.isFinite(Number(m[2]))&&Number(m[2])<=3600000&&Number(m[3])<=100000)result.push({stage:m[1],ms:Number(m[2]),calls:Number(m[3])});}return result.slice(0,20);}
function createStartTimingTransport({transport,record,now=()=>performance.now()}={}){
 if(typeof transport!=='function'||typeof record!=='function')throw Error('invalid_timing_transport');let sequence=0;
 const emit=value=>{try{record(value);}catch{}};
 return async(url,options={})=>{const info=descriptor(url,options);if(!info)return transport(url,options);const request=++sequence,start=now();emit({...info,request,phase:'begin',at:new Date().toISOString()});let response;
  try{response=await transport(url,options);return response;}finally{emit({...info,request,phase:'end',at:new Date().toISOString(),ms:Math.max(0,Math.round(now()-start)),status:response?.status??null,server:serverTimes(response?.headers?.get('server-timing'))});}
 };
}
function createStartTimingRecorder(directory){return event=>{
 let temp;try{const folder=fs.lstatSync(directory);if(!folder.isDirectory()||folder.isSymbolicLink())return false;
  if(!routes[event?.route]?.includes(event.action)||!['begin','end'].includes(event.phase)||!Number.isSafeInteger(event.request)||event.request<1||typeof event.at!=='string'||!Number.isFinite(Date.parse(event.at)))return false;
  const clean={at:event.at,request:event.request,route:event.route,action:event.action,phase:event.phase};if(event.phase==='end'){if(!Number.isSafeInteger(event.ms)||event.ms<0||event.ms>3600000||!(event.status===null||Number.isSafeInteger(event.status)&&event.status>=100&&event.status<=599))return false;clean.ms=event.ms;clean.status=event.status;clean.server=serverTimes((event.server??[]).filter(x=>stages.has(x.stage)).map(x=>`${x.stage};dur=${x.ms};desc="calls=${x.calls}"`).join(','));}
  const file=path.join(directory,'start-timings.json');let rows=[];try{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>262144)return false;rows=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(rows))return false;}catch(e){if(e.code!=='ENOENT')return false;}
  const data=JSON.stringify([...rows.slice(-127),clean])+'\n';if(Buffer.byteLength(data)>262144)return false;temp=path.join(directory,'start-timings-'+randomUUID()+'.tmp');fs.writeFileSync(temp,data,{mode:0o600,flag:'wx'});fs.renameSync(temp,file);temp=null;return true;
 }catch{return false;}finally{if(temp)try{fs.unlinkSync(temp);}catch{}}
};}
module.exports={createStartTimingTransport,createStartTimingRecorder};
