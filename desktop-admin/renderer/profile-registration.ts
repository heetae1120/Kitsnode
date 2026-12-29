import {useEffect,useState} from 'react';
import type {AdvertisingProfile,ProfileScope} from './saved-advertising-profiles';
import type {AdvertisingScheduleApi} from './profile-execution-panel';
import {startTiming} from './operation-start-flow';
export type Registration={kind:'saved'|'waiting'|'running'|'attention'|'stopped'|'completed'|'processing'|'unavailable';label:string;registered:boolean;nextStartAtMs:number|null;updatedAtMs?:number;reason?:string};
export type RegistrationTarget=ProfileScope&{profileId:string;revision:number};
export const registrationKey=(x:RegistrationTarget)=>JSON.stringify([x.connectionId,x.campaignId,x.groupId,x.productId,x.profileId,x.revision]);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const unavailable:Registration={kind:'unavailable',label:'예약 상태 확인 필요',registered:false,nextStartAtMs:null};
export function registrationView(value:unknown,target:RegistrationTarget,identity:{actorId:string;sessionId:string},at=Date.now()):Registration{
 if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||!['connectionId','campaignId','groupId','productId','profileId'].every(k=>value[k]===target[k as keyof RegistrationTarget]))return unavailable;
 if(value.record===null)return {kind:'saved',label:'설정 저장됨 · 예약 없음',registered:false,nextStartAtMs:null};
 const r=value.record;if(!object(r)||!Number.isSafeInteger(r.profileRevision)||!Number.isSafeInteger(r.updatedAtMs)||Number(r.updatedAtMs)<0||Number(r.updatedAtMs)>at||typeof r.phase!=='string')return unavailable;
 const updatedAtMs=Number(r.updatedAtMs);
 if(r.phase==='disarmed')return {kind:'stopped',label:r.reason==='daily_budget_reached'?'일일 광고비 한도 도달 · 종료':'중지 · 예약 없음',registered:false,nextStartAtMs:null,updatedAtMs,reason:typeof r.reason==='string'?r.reason:undefined};
 if(r.profileRevision!==target.revision)return {kind:'attention',label:'설정 변경 · 예약 재확인 필요',registered:false,nextStartAtMs:null};
 if(r.phase==='hold')return {kind:'attention',label:r.reason==='session_changed'?'권한 재확인 필요':'예약 처리 확인 필요',registered:false,nextStartAtMs:null,reason:typeof r.reason==='string'?r.reason:undefined};
 if(r.phase==='running')return {kind:'running',label:'실행 등록됨',registered:true,nextStartAtMs:null,updatedAtMs};
 if(r.phase==='off_confirmed')return {kind:'waiting',label:'예약 등록됨',registered:true,nextStartAtMs:null,updatedAtMs};
 if(['initializing','bootstrap_stopped','stop_sending','stopped','off_sending','campaign_on_sending','on_sending','on_confirmed','resume_sending'].includes(r.phase))return {kind:'processing',label:'운영 처리 확인 중',registered:false,nextStartAtMs:null};
 return unavailable;
}
export function withRegistrationTime(value:Registration,profile:Pick<AdvertisingProfile,'settings'|'schedule'>,at=Date.now()):Registration{
 if(value.kind!=='waiting')return value;const next=startTiming(profile,at);
 if(next.inside)return {...value,kind:'processing',label:'시작 시각 도달 · 실행 확인 중',nextStartAtMs:null};
 if(next.startsAtMs===null)return {...value,kind:'completed',label:'등록 일정 종료',registered:false,nextStartAtMs:null};
 return {...value,nextStartAtMs:next.startsAtMs};
}
export function useProfileRegistrations({identity,api,targets,active=true}:{identity:{actorId:string;sessionId:string};api?:AdvertisingScheduleApi;targets:RegistrationTarget[];active?:boolean}){
 const [snapshot,setSnapshot]=useState<{context:string;values:Record<string,Registration>}>({context:'',values:{}}),[epoch,setEpoch]=useState(0);
 const context=JSON.stringify([identity.actorId,identity.sessionId,targets.map(registrationKey).sort()]);
 useEffect(()=>{if(!active||!api)return;let live=true,pending=false;const requested=targets.map(t=>({...t}));
  const load=async()=>{if(pending)return;pending=true;try{const values:Record<string,Registration>={};for(let offset=0;offset<requested.length;offset+=4){if(!live)return;await Promise.allSettled(requested.slice(offset,offset+4).map(async t=>{try{const {revision,...input}=t;let timer:ReturnType<typeof setTimeout>|undefined;try{const result=await Promise.race([api.status(input),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),5000);})]);values[registrationKey(t)]=registrationView(result,t,identity);}finally{clearTimeout(timer);}}catch{values[registrationKey(t)]=unavailable;}}));}if(live)setSnapshot({context,values});}finally{pending=false;}};
  void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);return()=>{live=false;clearInterval(timer);};
 },[active,api,context,epoch]);
 return {values:snapshot.context===context?snapshot.values:{},refresh:()=>setEpoch(n=>n+1)};
}
