import type {AdvertisingProfile,AdvertisingProfilesApi,ProfileScope} from './saved-advertising-profiles';
import type {CrossExclusionApi} from './cross-exclusion-panel';
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
export type StartPlan={id:string;version:number;expiresAtMs:number;groups:{groupId:string;profileName:string;representativeKeyword:string;add:{keyword:string}[];remove:{keyword:string}[];preserve:{keyword:string}[]}[]};
type Identity={actorId:string;sessionId:string};
const bound=(x:unknown,identity:Identity,scope:ProfileScope):x is Record<string,unknown>=>object(x)&&x.status==='ready'&&x.actorId===identity.actorId&&x.sessionId===identity.sessionId&&x.connectionId===scope.connectionId;
/** Prepare is read-only against Naver. Only the final modal authorizes the
 * exact reviewed changes. Existing server cohort and start guards remain active. */
export async function prepareStartPlan({api,profiles,identity,scope,profile,current}:{api:CrossExclusionApi;profiles:AdvertisingProfilesApi;identity:Identity;scope:ProfileScope;profile:AdvertisingProfile;current:()=>boolean}):Promise<StartPlan>{
 const overview=await profiles.request({action:'overview',connectionId:scope.connectionId});
 if(!current()||!bound(overview,identity,scope)||!Array.isArray(overview.items))throw Error('광고주 설정을 다시 확인해 주세요.');
 const peers=overview.items.filter((p:unknown)=>object(p)&&p.selected===true&&p.campaignId===scope.campaignId);
 if(!peers.some((p:Record<string,unknown>)=>p.id===profile.id&&p.revision===profile.revision)||peers.some((p:Record<string,unknown>)=>typeof p.groupId!=='string'||typeof p.productId!=='string'))throw Error('선택 설정이 변경됐습니다. 다시 확인해 주세요.');
 const result=await api.request({action:'prepare',anchorGroupId:scope.groupId,connectionId:scope.connectionId,campaignId:scope.campaignId,operationId:crypto.randomUUID(),groups:peers.map((p:Record<string,unknown>)=>({groupId:p.groupId,productId:p.productId}))});
 if(!current()||!bound(result,identity,scope)||result.campaignId!==scope.campaignId||!object(result.plan))throw Error('광고 시작 준비를 확인하지 못했습니다. 같은 상품의 그룹이 운영 중인지 확인해 주세요.');
 const plan=result.plan;
 if(typeof plan.id!=='string'||!Number.isSafeInteger(plan.version)||!Number.isSafeInteger(plan.expiresAtMs)||Number(plan.expiresAtMs)<=Date.now()||!Array.isArray(plan.groups)||plan.groups.length>100||plan.groups.some(g=>!object(g)||typeof g.groupId!=='string'||typeof g.profileName!=='string'||typeof g.representativeKeyword!=='string'||['add','remove','preserve'].some(k=>!Array.isArray(g[k])||g[k].some((v:unknown)=>!object(v)||typeof v.keyword!=='string'))))throw Error('시작 준비 결과를 확인하지 못했습니다.');
 return plan as StartPlan;
}
export async function applyStartPlan({api,identity,scope,plan,current}:{api:CrossExclusionApi;identity:Identity;scope:ProfileScope;plan:StartPlan;current:()=>boolean}){
 if(!current()||plan.expiresAtMs<=Date.now())throw Error('최종 확인 시간이 지났습니다. 운영 시작을 다시 눌러 주세요.');
 for(const action of ['confirm','apply']){
  const x=await api.request({action,connectionId:scope.connectionId,campaignId:scope.campaignId,planId:plan.id,planVersion:plan.version,operationId:crypto.randomUUID()});
  if(!current()||!bound(x,identity,scope)||x.campaignId!==scope.campaignId||(action==='apply'?x.applied!==true:!object(x.plan)||x.plan.id!==plan.id||x.plan.version!==plan.version||x.plan.status!=='confirmed'))throw Error('광고 준비 적용 결과를 확인하지 못했습니다. 실제 상태를 다시 확인해 주세요. 자동으로 재전송하지 않습니다.');
 }
}
export function startTiming(profile:Pick<AdvertisingProfile,'settings'|'schedule'>,now=Date.now()){
 const dayMs=86400000,kst=32400000,midnight=Date.parse(new Date(now+kst).toISOString().slice(0,10)+'T00:00:00Z')-kst,intervals:number[][]=[];
 const first=profile.schedule.mode==='dated'?Math.max(midnight,Date.parse(profile.schedule.startDate+'T00:00:00Z')-kst):midnight;
 for(let n=-1;n<8;n++){const base=first+n*dayMs,date=new Date(base+kst).toISOString().slice(0,10),day=(new Date(base+kst).getUTCDay()+6)%7;if(profile.schedule.mode==='dated'&&(date<profile.schedule.startDate!||date>profile.schedule.endDate!))continue;for(const w of profile.settings.windows)if(w.day===day)intervals.push([base+w.startMinute*60000,base+w.endMinute*60000]);}
 intervals.sort((a,b)=>a[0]-b[0]);const merged:number[][]=[];for(const i of intervals){const last=merged.at(-1);if(last&&i[0]<=last[1])last[1]=Math.max(last[1],i[1]);else merged.push([...i]);}
 const inside=merged.find(([s,e])=>s<=now&&now<e),next=merged.find(([s])=>s>now);return {inside:!!inside,startsAtMs:inside?now:next?.[0]??null,endsAtMs:inside?.[1]??next?.[1]??null};
}
