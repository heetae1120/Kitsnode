import type {AdvertisingProfile,AdvertisingProfilesApi,ProfileScope} from './saved-advertising-profiles';
import type {ProfileExecutionApi} from './profile-execution-panel';
import {startTiming,takePreviewOverview,type StartPreview} from './operation-start-flow';
import {preparationReads} from './preparation-reads';

export type GroupStartTarget={scope:ProfileScope;profile:AdvertisingProfile;groupName?:string};
export type GroupStartResult={groupId:string;keyword:string;status:'running'|'reserved'|'attention'|'not_attempted';message:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
type Identity={actorId:string;sessionId:string};
const canonical=(x:unknown):unknown=>Array.isArray(x)?x.map(canonical):object(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const bound=(x:unknown,identity:Identity,scope:ProfileScope):x is Record<string,unknown>=>object(x)&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId&&x.connectionId===scope.connectionId;

/** All selected targets must pass before the caller changes any advertising. */
export async function preflightReviewedGroups({targets,api,identity,current}:{targets:GroupStartTarget[];api:ProfileExecutionApi|undefined;identity:Identity;current:()=>boolean}):Promise<void>{
 if(!api?.preflight||!targets.length||new Set(targets.map(t=>t.scope.groupId)).size!==targets.length||targets.some(t=>t.scope.connectionId!==targets[0].scope.connectionId||t.scope.campaignId!==targets[0].scope.campaignId))throw Error('시작 전 점검 연결을 확인하지 못했습니다. 광고 상태를 변경하지 않았습니다.');
 const proofs:number[]=[];
 await preparationReads(targets,async({scope,profile})=>{
  if(!current())throw Error('화면이 변경되어 시작 전 점검을 취소했습니다.');
  const x=await api.preflight!({...scope,profileId:profile.id,expectedProfileRevision:profile.revision});
  if(!current()||!bound(x,identity,scope)||!Object.entries(scope).every(([k,v])=>x[k]===v)||x.profileId!==profile.id||x.profileRevision!==profile.revision||x.mode!=='read_only'||!Number.isSafeInteger(x.checkedAtMs)||Number(x.checkedAtMs)>Date.now()||Date.now()-Number(x.checkedAtMs)>60000){
   const reason=object(x)&&typeof x.reason==='string'?x.reason:'';
   const labels:Record<string,string>={rank_source_not_ready:'순위 수집 연결을 확인해 주세요.',budget_reached:'설정한 일일 예산에 도달했습니다.',budget_unavailable:'최신 광고비를 확인하지 못했습니다.',profile_changed:'저장 설정이 변경되었습니다.',profile_not_applied:'저장 설정을 다시 선택해 주세요.',group_busy:'선택한 그룹에 실행 중이거나 확인되지 않은 요청이 있습니다.',permission_required:'현재 광고 변경 권한을 확인해 주세요.',session_unavailable:'현재 프로그램 로그인 세션을 확인하지 못했습니다.',preflight_timeout:'서버의 준비 점검 응답 시간이 초과됐습니다. 잠시 후 준비 상태를 다시 확인해 주세요.',preflight_rate_limited:'조회 요청이 많아 점검이 보류됐습니다. 잠시 후 다시 확인해 주세요.',preflight_unavailable:'서버의 준비 점검 응답을 확인하지 못했습니다.',target_unavailable:'현재 상품의 연결·입찰 상태를 확인하지 못했습니다.',target_unverified:'상품 연결의 최신 확인이 필요합니다. 상품 정보를 다시 조회해 주세요.',control_unavailable:'자동입찰 실행 상태를 조회하지 못했습니다.',control_changed:'점검 중 자동입찰 실행 상태가 바뀌었습니다. 다시 확인해 주세요.',authority_changed:'점검 중 로그인 세션이나 광고 권한이 바뀌었습니다. 다시 확인해 주세요.',execution_disabled:'서버의 자동입찰 실행이 비활성 상태입니다.',unresolved_attempt:'처리 결과가 확인되지 않은 기존 입찰 요청이 있습니다.'};
   throw Error(`시작 전 점검을 통과하지 못했습니다. ${labels[reason]??'대상·권한·실행 상태를 다시 확인해 주세요.'} 광고 상태를 변경하지 않았습니다.`);
  }
  proofs.push(Number(x.checkedAtMs));
 });
 if(!current()||proofs.some(t=>Date.now()-t>60000||t>Date.now()))throw Error('점검 유효 시간이 지나 광고 상태를 변경하지 않았습니다. 다시 확인해 주세요.');
}

/** The server preview has already classified these exact ads as the same product. */
export async function readGroupStartTargets({api,identity,scope,preview,current}:{api:AdvertisingProfilesApi;identity:Identity;scope:ProfileScope;preview:StartPreview;current:()=>boolean}):Promise<GroupStartTarget[]>{
 const x=takePreviewOverview(preview,api,identity,scope)??await api.request({action:'overview',connectionId:scope.connectionId});
 if(!current()||!bound(x,identity,scope)||!Array.isArray(x.items))throw Error('그룹별 저장 설정을 확인하지 못했습니다.');
 return preview.groups.map(g=>{
  const found=(x.items as unknown[]).filter(p=>object(p)&&p.selected===true&&p.campaignId===scope.campaignId&&p.groupId===g.groupId&&p.productId===g.productId&&p.id===g.profileId&&p.revision===g.profileRevision&&p.representativeKeyword===g.representativeKeyword);
  const p=found[0];
  if(found.length!==1||!object(p)||p.device!=='pc'||p.searchSurface!=='shopping'||!object(p.settings)||!Array.isArray(p.settings.windows)||!object(p.schedule)||!['stop_ad','bid_only'].includes(String(p.schedule.endAction)))throw Error('그룹별 조건이 변경됐거나 지원하지 않는 설정입니다. 다시 확인해 주세요.');
  return {scope:{...scope,groupId:g.groupId,productId:g.productId},profile:structuredClone(p) as AdvertisingProfile};
 });
}

/** Reuse the one reviewed preparation; never reprepare after a peer has started. */
export async function startReviewedGroups({targets,api,profiles,identity,current,onResult}:{targets:GroupStartTarget[];api:ProfileExecutionApi;profiles:AdvertisingProfilesApi;identity:Identity;current:()=>boolean;onResult:(results:GroupStartResult[])=>void}):Promise<GroupStartResult[]>{
 if(!targets.length||new Set(targets.map(t=>t.scope.groupId)).size!==targets.length)throw Error('시작할 그룹을 다시 선택해 주세요.');
 if(targets.some(t=>t.scope.connectionId!==targets[0].scope.connectionId||t.scope.campaignId!==targets[0].scope.campaignId))throw Error('서로 다른 광고주·캠페인의 그룹을 함께 시작할 수 없습니다.');
 const results:GroupStartResult[]=targets.map(t=>({groupId:t.scope.groupId,keyword:t.profile.representativeKeyword??'',status:'not_attempted',message:'아직 요청하지 않음'}));
 const emit=()=>onResult(results.map(r=>({...r})));
 emit();
 // Check the whole reviewed set before the first start, then each target again.
 const fingerprint=(p:AdvertisingProfile)=>JSON.stringify(canonical(Object.fromEntries(['id','revision','selected','name','representativeKeyword','device','searchSurface','settings','schedule'].map(k=>[k,p[k as keyof AdvertisingProfile]]))));
 const latest=await readGroupStartTargets({api:profiles,identity,scope:targets[0].scope,preview:{expiresAtMs:Date.now()+1,groups:targets.map(t=>({groupId:t.scope.groupId,productId:t.scope.productId,profileId:t.profile.id,profileRevision:t.profile.revision,representativeKeyword:t.profile.representativeKeyword!,profileName:t.profile.name,groupEnabled:false,add:[],remove:[],preserve:[]}))},current});
 if(latest.some((t,i)=>fingerprint(t.profile)!==fingerprint(targets[i].profile)))throw Error('검토한 그룹 조건이 변경됐습니다. 다시 확인해 주세요.');
 if(targets.some(t=>startTiming(t.profile).startsAtMs===null))throw Error('운영 기간이 끝난 그룹이 있습니다. 그룹 선택과 시간표를 다시 확인해 주세요.');
 for(let i=0;i<targets.length;i++){
  if(!current())break;
  const {scope,profile}=targets[i];
  if(startTiming(profile).startsAtMs===null){results[i]={...results[i],status:'attention',message:'다음 운영 시간이 없어 요청하지 않았습니다.'};emit();break;}
  try{
   results[i]={...results[i],status:'attention',message:`3/3 운영 시작 · ${i+1}/${targets.length} 그룹의 시작·예약 등록을 확인하고 있습니다…`};emit();
   const x=await api.start({...scope,profileId:profile.id,expectedProfileRevision:profile.revision,operationId:crypto.randomUUID(),...(profile.schedule.endAction==='stop_ad'?{manageAdvertising:true as const}:{})});
   const verified=current()&&bound(x,identity,scope)&&x.productId===scope.productId&&(x.groupId===undefined||x.groupId===scope.groupId)&&(x.campaignId===undefined||x.campaignId===scope.campaignId)&&x.profileId===profile.id&&x.profileRevision===profile.revision;
   const phase=verified?x.advertisingSchedulePhase:null;
   if(!verified||profile.schedule.endAction==='stop_ad'&&(x.advertisingScheduleArmed!==true||!['running','off_confirmed'].includes(String(phase)))){
    results[i]={...results[i],status:'attention',message:'시작·예약 결과 확인 필요. 자동 재요청하지 않습니다.'};emit();break;
   }
   const bidOnlyWaiting=profile.schedule.endAction==='bid_only'&&!startTiming(profile).inside;
   results[i]={...results[i],status:phase==='off_confirmed'||bidOnlyWaiting?'reserved':'running',message:profile.schedule.endAction==='bid_only'?(bidOnlyWaiting?'입찰 조정 예약 · 광고 스위치 유지':'입찰 조정 시작 · 광고 스위치 유지'):phase==='off_confirmed'?'예약 등록·그룹 OFF 확인':'광고·자동입찰 시작 확인'};emit();
  }catch{results[i]={...results[i],status:'attention',message:'요청 결과 확인 필요. 나머지 그룹 요청을 중단했습니다.'};emit();break;}
 }
 emit();return results;
}
