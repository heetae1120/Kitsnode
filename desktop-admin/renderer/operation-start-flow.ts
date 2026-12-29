import type {CampaignAdvertisingApi} from './campaign-advertising-panel';
import type {AdvertisingProfile,AdvertisingProfilesApi,ProfileScope} from './saved-advertising-profiles';
import type {GroupAdvertisingApi} from './group-advertising-panel';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import {preparationReads} from './preparation-reads';
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export type StartPlan={id:string;version:number;expiresAtMs:number;groups:{groupId:string;profileId?:string;profileRevision?:number;profileName:string;representativeKeyword:string;add:{keyword:string}[];remove:{keyword:string}[];preserve:{keyword:string}[]}[]};
type Identity={actorId:string;sessionId:string};
const bound=(x:unknown,identity:Identity,scope:ProfileScope):x is Record<string,unknown>=>object(x)&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId&&x.connectionId===scope.connectionId;
/** Prepare is read-only against Naver. Only the final modal authorizes the
 * exact reviewed changes. Existing server cohort and start guards remain active. */
export async function prepareStartPlan({api,profiles,identity,scope,profile,current}:{api:CrossExclusionApi;profiles:AdvertisingProfilesApi;identity:Identity;scope:ProfileScope;profile:AdvertisingProfile;current:()=>boolean}):Promise<StartPlan>{
 const overview=await profiles.request({action:'overview',connectionId:scope.connectionId});
 if(!current()||!bound(overview,identity,scope)||!Array.isArray(overview.items))throw Error('광고주 설정을 다시 확인해 주세요.');
 const peers=overview.items.filter((p:unknown)=>object(p)&&p.selected===true&&p.campaignId===scope.campaignId);
 if(profile.schedule.endAction==='stop_ad'){
  const timetable=(p:AdvertisingProfile)=>JSON.stringify(normalized({schedule:p.schedule,windows:p.settings.windows.map(w=>({day:w.day,startMinute:w.startMinute,endMinute:w.endMinute})).sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute)}));
  if(peers.some((p:AdvertisingProfile)=>p.schedule?.endAction!=='stop_ad'||timetable(p)!==timetable(profile)))throw Error('같은 캠페인의 광고 시간표를 동일하게 맞춰 주세요. 캠페인 ON/OFF는 모든 그룹에 적용됩니다.');
 }

 if(!peers.some((p:Record<string,unknown>)=>p.id===profile.id&&p.revision===profile.revision)||peers.some((p:Record<string,unknown>)=>typeof p.groupId!=='string'||typeof p.productId!=='string'))throw Error('선택 설정이 변경됐습니다. 다시 확인해 주세요.');
 const result=await api.request({action:'prepare',anchorGroupId:scope.groupId,connectionId:scope.connectionId,campaignId:scope.campaignId,operationId:crypto.randomUUID(),groups:peers.map((p:Record<string,unknown>)=>({groupId:p.groupId,productId:p.productId}))});
 if(!current()||!bound(result,identity,scope)||result.campaignId!==scope.campaignId||!object(result.plan))throw Error(startPreparationError(result));
 const plan=result.plan;
 if(typeof plan.id!=='string'||!Number.isSafeInteger(plan.version)||!Number.isSafeInteger(plan.expiresAtMs)||Number(plan.expiresAtMs)<=Date.now()||!Array.isArray(plan.groups)||plan.groups.length>100||plan.groups.some(g=>!object(g)||typeof g.groupId!=='string'||typeof g.profileName!=='string'||typeof g.representativeKeyword!=='string'||['add','remove','preserve'].some(k=>!Array.isArray(g[k])||g[k].some((v:unknown)=>!object(v)||typeof v.keyword!=='string'))))throw Error('시작 준비 결과를 확인하지 못했습니다.');
 return plan as StartPlan;
}
export type StartPreview={expiresAtMs:number;groups:(StartPlan['groups'][number]&{productId:string;groupEnabled:boolean})[]};
// Only the immediate target-list read may consume this exact preview's list.
// Final confirmation and start always fetch current settings again.
const previewOverviews=new WeakMap<object,{overview:unknown;profiles:AdvertisingProfilesApi;identity:Identity;scope:ProfileScope;at:number}>();
export function takePreviewOverview(preview:StartPreview,profiles:AdvertisingProfilesApi,identity:Identity,scope:ProfileScope):unknown{
 const saved=previewOverviews.get(preview);previewOverviews.delete(preview);
 if(!saved||saved.profiles!==profiles||saved.identity.actorId!==identity.actorId||saved.identity.sessionId!==identity.sessionId||(['connectionId','campaignId','groupId','productId'] as const).some(k=>saved.scope[k]!==scope[k])||Date.now()<saved.at||Date.now()-saved.at>30000||preview.expiresAtMs<=Date.now())return undefined;
 return saved.overview;
}
export async function previewStartPlan({api,profiles,identity,scope,profile,current,reviewingReplacement=false}:{api:CrossExclusionApi;profiles:AdvertisingProfilesApi;identity:Identity;scope:ProfileScope;profile:AdvertisingProfile;current:()=>boolean;reviewingReplacement?:boolean}):Promise<StartPreview>{
 const overviewStartedAt=Date.now();
 const overview=await profiles.request({action:'overview',connectionId:scope.connectionId});
 if(!current()||!bound(overview,identity,scope)||!Array.isArray(overview.items))throw Error('저장 설정을 확인하지 못했습니다. 다시 조회해 주세요.');
 const peers=overview.items.filter((p:unknown)=>object(p)&&p.selected===true&&p.campaignId===scope.campaignId);
 if(profile.schedule.endAction==='stop_ad'&&!reviewingReplacement){
  const timetable=(p:AdvertisingProfile)=>JSON.stringify(normalized({schedule:p.schedule,windows:p.settings.windows.map(w=>({day:w.day,startMinute:w.startMinute,endMinute:w.endMinute})).sort((a,b)=>a.day-b.day||a.startMinute-b.startMinute)}));
  if(peers.some((p:AdvertisingProfile)=>p.schedule?.endAction!=='stop_ad'||timetable(p)!==timetable(profile)))throw Error('같은 캠페인의 광고 시간표를 동일하게 맞춰 주세요. 캠페인 ON/OFF는 모든 그룹에 적용됩니다.');
 }

 if(!peers.some((p:Record<string,unknown>)=>p.id===profile.id&&p.revision===profile.revision))throw Error('선택 설정이 변경됐습니다. 다시 확인해 주세요.');
 const x=await api.request({action:'preview',anchorGroupId:scope.groupId,connectionId:scope.connectionId,campaignId:scope.campaignId,operationId:crypto.randomUUID(),groups:peers.map((p:Record<string,unknown>)=>({groupId:p.groupId,productId:p.productId}))});
 if(!current()||!bound(x,identity,scope)||x.campaignId!==scope.campaignId||!object(x.preview))throw Error(startPreparationError(x));
 const v=x.preview;
 if(!Number.isSafeInteger(v.expiresAtMs)||Number(v.expiresAtMs)<=Date.now()||!Array.isArray(v.groups)||!v.groups.length||v.groups.length>70||v.groups.some(g=>!object(g)||typeof g.groupId!=='string'||typeof g.productId!=='string'||typeof g.groupEnabled!=='boolean'||typeof g.profileId!=='string'||!Number.isSafeInteger(g.profileRevision)||['add','remove','preserve'].some(k=>!Array.isArray(g[k])))||!v.groups.some(g=>g.groupId===scope.groupId&&g.productId===scope.productId&&g.profileId===profile.id&&g.profileRevision===profile.revision))throw Error('시작 준비 결과를 확인하지 못했습니다. 광고 상태를 다시 조회해 주세요.');
 previewOverviews.set(v,{overview:structuredClone(overview),profiles,identity:{...identity},scope:{...scope},at:overviewStartedAt});
 return v as StartPreview;
}
function startPreparationError(x:unknown){
 const reason=object(x)?x.reason:null;
 if(reason==='profiles_unavailable'||reason==='group_running_or_unverified')return '같은 상품의 그룹에서 자동입찰이 실행 중이거나 설정을 확인하지 못했습니다. 운영 현황을 확인해 주세요.';
 if(reason==='cohort_unverified')return '네이버 상품 연결을 확인하지 못했습니다. 상품 정보를 다시 불러와 주세요.';
 if(reason==='group_not_stopped_or_unverified')return '준비할 그룹의 OFF 상태를 확인하지 못했습니다. 광고 상태를 새로고침해 주세요.';
 if(reason==='planning_conflict')return '대표 키워드와 제외 검색어가 충돌합니다. 같은 상품의 대표 키워드 설정을 확인해 주세요.';
 return '광고 시작 준비를 확인하지 못했습니다. 연결 상태와 광고 권한을 확인해 주세요.';
}
const normalized=(x:unknown):unknown=>Array.isArray(x)?x.map(normalized):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,normalized(x[k])])):x;
const reviewedGroups=(groups:StartPlan['groups'])=>JSON.stringify(normalized([...groups].sort((a,b)=>a.groupId.localeCompare(b.groupId)).map(g=>({groupId:g.groupId,profileId:g.profileId,profileRevision:g.profileRevision,representativeKeyword:g.representativeKeyword,...Object.fromEntries(['add','remove','preserve'].map(k=>[k,[...g[k as 'add']].sort((a,b)=>JSON.stringify(normalized(a)).localeCompare(JSON.stringify(normalized(b))))]))}))));
export async function executeReviewedPreparation({api,profiles,groupApi,identity,scope,profile,preview,current,progress,managedStartGroups,campaignApi}:{campaignApi?:CampaignAdvertisingApi;api:CrossExclusionApi;profiles:AdvertisingProfilesApi;groupApi:GroupAdvertisingApi;identity:Identity;scope:ProfileScope;profile:AdvertisingProfile;preview:StartPreview;current:()=>boolean;progress:(message:string)=>void;managedStartGroups?:string[]}){
 const live=()=>{if(!current())throw Error('시작 처리를 중단했습니다. 광고 상태를 확인해 주세요.');};
 live();if(preview.expiresAtMs<=Date.now())throw Error('최종 확인 시간이 지났습니다. 운영 시작을 다시 눌러 주세요.');
 async function switchGroup(g:StartPreview['groups'][number],enabled:boolean){
  live();const target={...scope,groupId:g.groupId,productId:g.productId};
  const valid=(x:unknown):x is Record<string,unknown>=>bound(x,identity,scope)&&Object.entries(target).every(([k,v])=>x[k]===v)&&typeof x.groupEnabled==='boolean'&&x.automationRunning===false&&x.inFlight===false;
  const before=await groupApi.request({action:'read',...target});live();
  if(!valid(before))throw Error('그룹 상태를 확인하지 못했거나 자동입찰이 실행 중입니다. 운영 현황을 확인해 주세요.');
  if(before.groupEnabled===enabled)return;
  if(before.writeEnabled!==true)throw Error('그룹 광고 변경 권한을 확인하지 못했습니다.');
  const after=await groupApi.request({action:'update',...target,enabled,operationId:crypto.randomUUID()});live();
  if(!valid(after)||after.applied!==true||after.groupEnabled!==enabled)throw Error('그룹 광고 변경 결과가 불확실합니다. 현재 상태를 확인해 주세요. 자동으로 재요청하지 않습니다.');
 }
 const overview=await profiles.request({action:'overview',connectionId:scope.connectionId});live();
 const currentProfiles=bound(overview,identity,scope)&&Array.isArray(overview.items)?overview.items:null;
 if(!currentProfiles||preview.groups.some(g=>!currentProfiles.some((p:unknown)=>object(p)&&p.selected===true&&p.campaignId===scope.campaignId&&p.groupId===g.groupId&&p.productId===g.productId&&p.id===g.profileId&&p.revision===g.profileRevision)))throw Error('저장 설정이 변경되었습니다. 운영 시작에서 다시 확인해 주세요.');
 // Validate every peer before the first write so a running peer does not
 // cause an avoidable partial pause. Each mutation still takes a fresh proof.
 await preparationReads(preview.groups,async g=>{live();const x=await groupApi.request({action:'read',...scope,groupId:g.groupId,productId:g.productId});live();if(!bound(x,identity,scope)||x.campaignId!==scope.campaignId||x.groupId!==g.groupId||x.productId!==g.productId||typeof x.groupEnabled!=='boolean'||x.groupEnabled!==g.groupEnabled||x.automationRunning!==false||x.inFlight!==false||x.groupEnabled&&x.writeEnabled!==true)throw Error('준비할 그룹의 상태나 변경 권한을 확인하지 못했습니다. 운영 중인 그룹이 있는지 확인해 주세요.');});
 const campaignGate=campaignApi&&profile.schedule.endAction==='stop_ad';
 if(campaignGate){
  progress('광고 시작 준비 중…');const target={connectionId:scope.connectionId,campaignId:scope.campaignId};
  const before=await campaignApi.request({action:'read',...target});live();
  if(!bound(before,identity,scope)||before.campaignId!==scope.campaignId||typeof before.campaignEnabled!=='boolean')throw Error('캠페인 상태를 확인하지 못했습니다.');
  // OFF also cancels old reservations, even when the parent is already OFF.
  const off=await campaignApi.request({action:'update',...target,enabled:false,operationId:crypto.randomUUID()});live();
  if(!bound(off,identity,scope)||off.campaignId!==scope.campaignId||off.applied!==true||off.campaignEnabled!==false)throw Error('캠페인 종료를 확인하지 못했습니다. 상태를 확인해 주세요.');
 }
 progress('1/3 광고 준비 · 필요한 그룹을 잠시 OFF로 전환하고 있습니다…');
 for(const g of preview.groups)await switchGroup(g,false);
 progress('2/3 광고 준비 · 제외 검색어를 적용하고 있습니다…');live();
 const plan=await prepareStartPlan({api,profiles,identity,scope,profile,current});live();
 if(reviewedGroups(plan.groups)!==reviewedGroups(preview.groups))throw Error('설정이나 제외 검색어가 변경되어 시작을 보류했습니다. 준비한 그룹은 OFF 상태입니다. 운영 시작에서 변경 내용을 다시 확인해 주세요.');
 await applyStartPlan({api,identity,scope,plan,current,progress});live();
 for(const g of preview.groups)if(campaignGate?(g.groupEnabled||managedStartGroups?.includes(g.groupId)||g.groupId===scope.groupId):g.groupEnabled&&(!managedStartGroups?.includes(g.groupId)&&(g.groupId!==scope.groupId||profile.schedule.endAction==='bid_only')))await switchGroup(g,true);
 progress('3/3 운영 시작 · 광고와 자동입찰 상태를 확인하고 있습니다…');
}
export async function applyStartPlan({api,identity,scope,plan,current,progress}:{progress?:(message:string)=>void;api:CrossExclusionApi;identity:Identity;scope:ProfileScope;plan:StartPlan;current:()=>boolean}){
 if(!current()||plan.expiresAtMs<=Date.now())throw Error('최종 확인 시간이 지났습니다. 운영 시작을 다시 눌러 주세요.');
 for(const action of ['confirm','apply']){
  progress?.(action==='confirm'?'2/3 광고 준비 · 제외 검색어 변경 내용을 확정하고 있습니다…':'2/3 광고 준비 · 네이버 적용과 결과를 확인하고 있습니다…');
  const x=await api.request({action,connectionId:scope.connectionId,campaignId:scope.campaignId,planId:plan.id,planVersion:plan.version,operationId:crypto.randomUUID()});
  if(!current()||!bound(x,identity,scope)||x.campaignId!==scope.campaignId||(action==='apply'?x.applied!==true:!object(x.plan)||x.plan.id!==plan.id||x.plan.version!==plan.version||x.plan.status!=='confirmed'))throw Error('광고 준비 적용 결과를 확인하지 못했습니다. 실제 상태를 다시 확인해 주세요. 자동으로 재전송하지 않습니다.');
 }
}
export function startTiming(profile:Pick<AdvertisingProfile,'settings'|'schedule'>,now=Date.now()){
 const dayMs=86400000,kst=32400000,midnight=Date.parse(new Date(now+kst).toISOString().slice(0,10)+'T00:00:00Z')-kst,intervals:number[][]=[];
 const first=profile.schedule.mode==='dated'?Math.max(midnight,Date.parse(profile.schedule.startDate+'T00:00:00Z')-kst):midnight;
 for(let n=-1;n<8;n++){const base=first+n*dayMs,date=new Date(base+kst).toISOString().slice(0,10),day=(new Date(base+kst).getUTCDay()+6)%7;if(profile.schedule.mode==='dated'&&(date<profile.schedule.startDate!||date>profile.schedule.endDate!))continue;for(const w of profile.settings.windows)if(w.day===day)intervals.push([base+w.startMinute*60000,base+w.endMinute*60000]);}
 intervals.sort((a,b)=>a[0]-b[0]);const merged:number[][]=[];for(const i of intervals){const last=merged.at(-1);if(last&&i[0]<=last[1])last[1]=Math.max(last[1],i[1]);else merged.push([...i]);}
 const weeklyMinutes=profile.settings.windows.reduce((sum,w)=>sum+w.endMinute-w.startMinute,0);const continuous=profile.schedule.mode==='weekly'&&weeklyMinutes>=10080&&Array.from({length:7},(_,day)=>{const windows=profile.settings.windows.filter(w=>w.day===day).sort((a,b)=>a.startMinute-b.startMinute);let end=0;for(const w of windows){if(w.startMinute>end)return false;end=Math.max(end,w.endMinute);}return end===1440;}).every(Boolean);
 const inside=merged.find(([s,e])=>s<=now&&now<e),next=merged.find(([s])=>s>now);return {inside:!!inside,startsAtMs:inside?now:next?.[0]??null,endsAtMs:continuous?null:inside?.[1]??next?.[1]??null};
}
