import {validProductSettings,type ProductWindow} from '../../src/components/agency/autobid-product-settings-panel';
import type {CampaignAdvertisingApi} from './campaign-advertising-panel';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import type {GroupAdvertisingApi} from './group-advertising-panel';
import type {MonitoredProduct} from './product-advertising-monitor';
import type {AdvertisingScheduleApi,ProfileExecutionApi} from './profile-execution-panel';
import {isAdvertisingProfile,type AdvertisingProfile,type AdvertisingProfilesApi,type ProfileScope} from './saved-advertising-profiles';
import {executeReviewedPreparation,previewStartPlan,startTiming,type StartPreview} from './operation-start-flow';
import {preflightReviewedGroups} from './group-start-flow';
import {preparationReads} from './preparation-reads';

type Identity={actorId:string;sessionId:string};
export type ReservationProduct=MonitoredProduct;
export type ReservationDates={startDate:string;startTime:string;endDate:string;endTime:string};
export type ReservationPeriod=ReservationDates&{startsAt:number;endsAt:number};
type BoundProfile=AdvertisingProfile&{campaignId:string;groupId:string;productId:string};
type Target={product:ReservationProduct;scope:ProfileScope;profile:AdvertisingProfile;data:Pick<AdvertisingProfile,'name'|'settings'|'representativeKeyword'|'searchSurface'|'device'|'schedule'>};
type Cohort={anchor:Target;preview:StartPreview};
export type ReservationReview={period:ReservationPeriod;targets:Target[];cohorts:Cohort[]};
export type ReservationResult={product:ReservationProduct;status:'waiting'|'saved'|'reserved'|'unconfirmed'};
export type ReservationServices={profiles:AdvertisingProfilesApi;campaign:CampaignAdvertisingApi;group:GroupAdvertisingApi;cross:CrossExclusionApi;execution:ProfileExecutionApi;schedule:AdvertisingScheduleApi};
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const dayMs=86400000,kst=32400000;
const fields=['campaignId','groupId','productId'] as const;
const key=(target:ReservationProduct)=>fields.map(field=>target[field]).join(':');
export const reservationProductKey=key;
const validTarget=(target:ReservationProduct)=>fields.every((field,i)=>new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(target[field]));
const name=(target:ReservationProduct)=>target.productName??'선택한 상품';
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):object(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const matches=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const bound=(x:unknown,identity:Identity,scope:Partial<ProfileScope>):x is Record<string,unknown>=>object(x)&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId&&Object.entries(scope).every(([k,v])=>x[k]===v);
const pick=(profile:AdvertisingProfile):Target['data']=>({name:profile.name,settings:profile.settings,representativeKeyword:profile.representativeKeyword,searchSurface:profile.searchSurface,device:profile.device,schedule:profile.schedule});

function dateAt(date:string,time:string){
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))return NaN;
 const day=Date.parse(date+'T00:00:00Z');
 return Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===date?Date.parse(date+'T'+time+':00+09:00'):NaN;
}
export function reservationPeriod(dates:ReservationDates,now=Date.now()):ReservationPeriod{
 const startsAt=dateAt(dates.startDate,dates.startTime),endsAt=dateAt(dates.endDate,dates.endTime);
 if(!Number.isFinite(startsAt)||!Number.isFinite(endsAt))throw Error('시작과 종료 날짜·시각을 모두 입력하세요.');
 if(startsAt<=now)throw Error('현재보다 늦은 시작 시각을 선택하세요.');
 if(endsAt<=startsAt)throw Error('종료 날짜와 시각은 시작보다 늦어야 합니다.');
 const first=Date.parse(dates.startDate+'T00:00:00+09:00'),last=Date.parse(dates.endDate+'T00:00:00+09:00');
 if((last-first)/dayMs>=7)throw Error('한 번의 예약은 서로 다른 요일을 포함하는 최대 7개 날짜까지 등록할 수 있습니다.');
 return {...dates,startsAt,endsAt};
}

export function reservationData(profile:AdvertisingProfile,period:ReservationPeriod,now=Date.now()):Target['data']{
 const start=Date.parse(period.startDate+'T00:00:00+09:00'),windows:ProductWindow[]=[];
 for(let day=start;day<period.endsAt;day+=dayMs){
  const weekday=(new Date(day+kst).getUTCDay()+6)%7;
  const existing=profile.settings.windows.find(w=>w.day===weekday)??profile.settings.windows[0];
  windows.push({...existing,day:weekday,startMinute:Math.max(0,(period.startsAt-day)/60000),endMinute:Math.min(1440,(period.endsAt-day)/60000)});
 }
 const settings={...profile.settings,windows};
 const schedule={mode:'dated',startDate:period.startDate,endDate:period.endDate,endAction:'stop_ad'} as const;
 const timing=startTiming({settings,schedule},now);
 if(!validProductSettings(settings)||timing.inside||timing.startsAtMs!==period.startsAt||timing.endsAtMs!==period.endsAt)throw Error('이 일정이 한 번의 예약으로 계산되는지 확인할 수 없습니다.');
 return {...pick(profile),name:(profile.name.slice(0,48)+' · '+period.startDate+' '+period.startTime+' 예약').slice(0,80),settings,schedule};
}

async function overview(api:AdvertisingProfilesApi,identity:Identity,connectionId:string){
 const value=await api.request({action:'overview',connectionId});
 if(!bound(value,identity,{connectionId})||!Array.isArray(value.items)||!value.items.every(p=>isAdvertisingProfile(p)&&validTarget(p as BoundProfile)))throw Error('저장한 상품 설정을 확인하지 못했습니다. 목록을 다시 조회해 주세요.');
 return value.items as BoundProfile[];
}
function verifySelection(rows:BoundProfile[],targets:{product:ReservationProduct;profile:AdvertisingProfile}[]){
 if(targets.some(t=>!rows.some(row=>key(row)===key(t.product)&&row.selected&&row.id===t.profile.id&&row.revision===t.profile.revision&&matches(pick(row),pick(t.profile)))))throw Error('검토 중 선택한 상품의 입찰 설정이 바뀌었습니다. 예약 내용을 다시 확인하세요.');
}
function verifyCampaignMembers(rows:BoundProfile[],products:ReservationProduct[]){
 const keys=new Set(products.map(key)),campaigns=new Set(products.map(product=>product.campaignId));
 if(rows.some(row=>row.selected&&campaigns.has(row.campaignId)&&!keys.has(key(row))))throw Error('같은 캠페인에 선택하지 않은 운영 설정이 있습니다. 캠페인 ON/OFF가 함께 적용되므로 해당 상품도 선택해 주세요.');
}
function cohortChanges(preview:StartPreview){
 return [...preview.groups].sort((a,b)=>a.groupId.localeCompare(b.groupId)).map(g=>({groupId:g.groupId,productId:g.productId,groupEnabled:g.groupEnabled,representativeKeyword:g.representativeKeyword,add:g.add,remove:g.remove,preserve:g.preserve}));
}
function live(current:()=>boolean,period:ReservationPeriod){
 if(!current())throw Error('화면이나 계정이 변경되어 남은 예약을 중단했습니다.');
 if(period.startsAt<=Date.now())throw Error('예약 시작 시각이 지나 남은 요청을 중단했습니다.');
}
async function verifyAdvertising(targets:Target[],identity:Identity,services:ReservationServices,current:()=>boolean,period:ReservationPeriod){
 const campaigns=[...new Set(targets.map(t=>t.scope.campaignId))];
 for(const campaignId of campaigns){
  live(current,period);
  const scope={connectionId:targets[0].scope.connectionId,campaignId},result=await services.campaign.request({action:'read',...scope});
  live(current,period);
  if(!bound(result,identity,scope)||result.campaignEnabled!==false||result.writeEnabled!==true||result.automationRunning!==false||result.inFlight!==false||!Array.isArray(result.enabledGroups))throw Error('캠페인이 OFF이고 입찰 처리 중인 작업이 없는지 확인해 주세요.');
  if(result.enabledGroups.some(g=>!object(g)||!targets.some(t=>t.scope.campaignId===campaignId&&t.scope.groupId===g.groupId)))throw Error('같은 캠페인에 선택하지 않은 ON 그룹이 있습니다. 예약 범위를 확인해 주세요.');
 }
 await preparationReads(targets,async({scope,product})=>{
  live(current,period);
  const result=await services.group.request({action:'read',...scope});
  live(current,period);
  if(!bound(result,identity,scope)||result.campaignEnabled!==false||typeof result.adEnabled!=='boolean'||typeof result.groupEnabled!=='boolean'||result.automationRunning!==false||result.inFlight!==false||result.writeEnabled!==true)throw Error(name(product)+'의 그룹·소재 상태와 캠페인 OFF 및 광고 변경 권한을 확인해 주세요.');
 });
}

export async function reviewReservations({identity,connectionId,products,period,services,current,overrides,keywords}:{identity:Identity;connectionId:string;products:ReservationProduct[];period:ReservationPeriod;services:ReservationServices;current:()=>boolean;overrides?:Map<string,AdvertisingProfile['settings']>;keywords?:Map<string,string>}):Promise<ReservationReview>{
 live(current,period);
 if(!products.length||products.some(p=>!validTarget(p))||new Set(products.map(p=>p.groupId)).size!==products.length)throw Error('예약할 광고그룹마다 상품을 하나씩 선택하세요.');
 const rows=await overview(services.profiles,identity,connectionId);
 verifyCampaignMembers(rows,products);
 const targets=products.map(product=>{
  const found=rows.filter(row=>row.selected&&key(row)===key(product));
  const profile=found[0];
  const settings=overrides?.get(key(product))??profile?.settings;
  const representativeKeyword=keywords?.get(key(product))??profile?.representativeKeyword;
  if(!representativeKeyword?.trim()||representativeKeyword.length>100||/[\u0000-\u001f\u007f]/.test(representativeKeyword))throw Error(name(product)+'의 대표 키워드를 1~100자로 입력하세요.');
  if(found.length!==1||profile.device!=='pc'||profile.searchSurface!=='shopping'||!settings?.dailyBudget)throw Error(name(product)+'의 입찰 설정에서 대표 키워드와 광고비 한도를 먼저 저장해 주세요.');
  const scope={connectionId,campaignId:product.campaignId,groupId:product.groupId,productId:product.productId};
  return {product,scope,profile,data:reservationData({...profile,representativeKeyword:representativeKeyword.trim(),settings:structuredClone(settings)},period)};
 });
 const candidates=rows.filter(row=>products.some(product=>key(row)===key(product)));
 await preparationReads(candidates,async profile=>{
  const scope={connectionId,campaignId:profile.campaignId,groupId:profile.groupId,productId:profile.productId,profileId:profile.id};
  const status=await services.schedule.status(scope);
  live(current,period);
  if(!bound(status,identity,scope))throw Error('기존 예약 상태를 확인할 수 없습니다.');
  const record=status.record;
  const ended=object(record)&&['off_confirmed','hold'].includes(String(record.phase))&&startTiming(profile).startsAtMs===null;
  if(record!==null&&!(object(record)&&record.phase==='disarmed')&&!ended)throw Error('선택한 상품에 진행 중이거나 확인이 필요한 예약이 있습니다. 현재 상태를 확인해 주세요.');
 });
 await verifyAdvertising(targets,identity,services,current,period);
 const cohorts:Cohort[]=[],covered=new Set<string>();
 for(const anchor of targets){
  if(covered.has(anchor.scope.groupId))continue;
  const preview=await previewStartPlan({api:services.cross,profiles:services.profiles,identity,scope:anchor.scope,profile:anchor.profile,current,reviewingReplacement:true});
  live(current,period);
  if(preview.groups.some(g=>covered.has(g.groupId)||!targets.some(t=>t.scope.groupId===g.groupId&&t.scope.productId===g.productId)))throw Error('같은 상품의 교차 제외가 연결된 광고그룹도 함께 선택해 주세요.');
  preview.groups.forEach(g=>covered.add(g.groupId));cohorts.push({anchor,preview});
 }
 return {period,targets,cohorts};
}

export async function registerReservations({identity,review,services,current,progress,results}:{identity:Identity;review:ReservationReview;services:ReservationServices;current:()=>boolean;progress:(message:string)=>void;results:(value:ReservationResult[])=>void}){
 const {targets,period,cohorts}=review,connectionId=targets[0].scope.connectionId;
 const currentPeriod=()=>current()&&Date.now()<period.startsAt;
 const outcomes:ReservationResult[]=targets.map(t=>({product:t.product,status:'waiting'}));
 const setResult=(index:number,status:ReservationResult['status'])=>{outcomes[index]={...outcomes[index],status};results(outcomes.slice());};
 results(outcomes);
 let rows=await overview(services.profiles,identity,connectionId);
 verifySelection(rows,targets);verifyCampaignMembers(rows,targets.map(t=>t.product));
 await verifyAdvertising(targets,identity,services,current,period);
 const active:Target[]=[];
 for(const [index,target] of targets.entries()){
  live(current,period);progress(name(target.product)+'의 예약 설정 저장 중…');setResult(index,'unconfirmed');
  const profileId=crypto.randomUUID();
  const saved=await services.profiles.request({action:'save',...target.scope,profileId,expectedRevision:0,operationId:crypto.randomUUID(),...target.data});
  live(current,period);
  if(!bound(saved,identity,target.scope)||!isAdvertisingProfile(saved.item)||saved.item.id!==profileId||saved.item.selected||!matches(pick(saved.item),target.data))throw Error('예약 설정 저장 결과를 확인하지 못했습니다. 남은 요청을 중단했습니다.');
  setResult(index,'saved');active.push({...target,profile:saved.item});
 }
 rows=await overview(services.profiles,identity,connectionId);
 verifySelection(rows,targets);verifyCampaignMembers(rows,targets.map(t=>t.product));
 for(const [index,target] of active.entries()){
  live(current,period);
  const profileId=target.profile.id;
  const selected=await services.profiles.request({action:'select',...target.scope,profileId,expectedRevision:target.profile.revision,operationId:crypto.randomUUID()});
  live(current,period);
  if(!bound(selected,identity,target.scope)||!isAdvertisingProfile(selected.item)||selected.item.id!==profileId||!selected.item.selected||!matches(pick(selected.item),target.data)){setResult(index,'unconfirmed');throw Error('새 예약 설정이 선택됐는지 확인하지 못했습니다. 남은 요청을 중단했습니다.');}
  target.profile=selected.item;
 }
 rows=await overview(services.profiles,identity,connectionId);
 verifySelection(rows,active);verifyCampaignMembers(rows,targets.map(t=>t.product));
 for(const campaignId of new Set(active.map(t=>t.scope.campaignId))){
  const campaignTargets=active.filter(t=>t.scope.campaignId===campaignId);
  live(current,period);progress('선택한 상품의 예약 가능 상태 확인 중…');
  await preflightReviewedGroups({targets:campaignTargets,api:services.execution,identity,current:currentPeriod});
  await verifyAdvertising(campaignTargets,identity,services,current,period);
  for(const {anchor,preview:reviewed} of cohorts.filter(c=>c.anchor.scope.campaignId===campaignId)){
   const {scope,profile}=campaignTargets.find(t=>t.scope.groupId===anchor.scope.groupId)!;
   const preview=await previewStartPlan({api:services.cross,profiles:services.profiles,identity,scope,profile,current:currentPeriod});
   if(!matches(cohortChanges(reviewed),cohortChanges(preview)))throw Error('검토 이후 광고그룹 또는 제외 검색어가 바뀌었습니다. 현재 상태를 다시 확인하세요.');
   await executeReviewedPreparation({api:services.cross,profiles:services.profiles,groupApi:services.group,identity,scope,profile,preview,current:currentPeriod,progress,managedStartGroups:campaignTargets.map(t=>t.scope.groupId)});
  }
  await verifyAdvertising(campaignTargets,identity,services,current,period);
  for(const {scope,profile,product} of campaignTargets){
   const index=active.findIndex(t=>t.scope.groupId===scope.groupId);
   live(current,period);progress(name(product)+'의 광고 예약 등록 확인 중…');setResult(index,'unconfirmed');
   await verifyAdvertising(campaignTargets,identity,services,current,period);
   const result=await services.execution.start({...scope,profileId:profile.id,expectedProfileRevision:profile.revision,operationId:crypto.randomUUID(),manageAdvertising:true,reservationOnly:true});
   if(!current()||!bound(result,identity,{connectionId:scope.connectionId,productId:scope.productId})||result.profileId!==profile.id||result.profileRevision!==profile.revision||result.automationState!=='reserved'||result.advertisingScheduleArmed!==true||result.advertisingSchedulePhase!=='off_confirmed')throw Error('예약 등록 응답을 확인하지 못했습니다. 성공한 예약은 그대로 유지되며 남은 요청을 중단했습니다.');
   const request={...scope,profileId:profile.id},status=await services.schedule.status(request);
   if(!current()||!bound(status,identity,request)||!object(status.record)||status.record.phase!=='off_confirmed'||status.record.profileRevision!==profile.revision)throw Error('예약 등록 후 상태를 다시 확인하지 못했습니다. 남은 요청을 중단했습니다.');
   const switches=await services.group.request({action:'read',...scope});
   if(!current()||!bound(switches,identity,scope)||switches.campaignEnabled!==false||switches.groupEnabled!==true||switches.adEnabled!==true)throw Error('예약 준비 상태를 다시 확인해 주세요. 캠페인 OFF, 광고그룹과 소재 ON을 확인하지 못했습니다.');
   setResult(index,'reserved');
  }
 }
 return outcomes;
}
