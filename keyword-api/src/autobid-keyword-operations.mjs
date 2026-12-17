// Offline analysis only. Nothing in this module authorizes provider reads/writes.
// Scope, provenance and observations must be bound by an authenticated server.
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const text=(x,max=120)=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=max&&!/[\u0000-\u001f\u007f]/u.test(x);
const whole=x=>Number.isSafeInteger(x)&&x>=0;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(`${x}T00:00:00Z`))&&new Date(`${x}T00:00:00Z`).toISOString().slice(0,10)===x;
const period=p=>object(p)&&date(p.from)&&date(p.to)&&p.from<=p.to;
const key=s=>s.trim().normalize('NFC').toLocaleUpperCase('en-US');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const scope=s=>object(s)&&uuid(s.connectionId)&&id(s.campaignId,'cmp')&&id(s.groupId,'grp')&&(s.productId==null||id(s.productId,'nad'));
const scopeKey=s=>`${s.connectionId}/${s.campaignId}/${s.groupId}`;
const samePeriod=(a,b)=>a.from===b.from&&a.to===b.to;
const fail=(reason,extra={})=>({ok:false,reason,...extra});
const devices=g=>g.deviceScopeVerified===true&&Array.isArray(g.devices)&&g.devices.length>0&&new Set(g.devices).size===g.devices.length&&g.devices.every(d=>['PC','MOBILE'].includes(d))?g.devices:null;
const disjoint=(a,b)=>{const aa=devices(a),bb=devices(b);return aa!==null&&bb!==null&&aa.every(d=>!bb.includes(d));};

function csvRows(csv){
 const rows=[];let row=[],value='',quoted=false,closed=false;
 for(let i=0;i<csv.length;i++){
  const c=csv[i];
  if(quoted){if(c==='"'){if(csv[i+1]==='"'){value+='"';i++;}else{quoted=false;closed=true;}}else value+=c;continue;}
  if(closed&&c!==','&&c!=='\n'&&c!=='\r')throw Error('invalid_csv');
  if(c==='"'){if(value.length||closed)throw Error('invalid_csv');quoted=true;}
  else if(c===','){row.push(value);value='';closed=false;}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&csv[i+1]==='\n')i++;row.push(value);if(row.some(x=>x!==''))rows.push(row);row=[];value='';closed=false;}
  else value+=c;
 }
 if(quoted)throw Error('invalid_csv');
 row.push(value);if(row.some(x=>x!==''))rows.push(row);return rows;
}
const numeric=(raw,{percent=false}={})=>{
 const s=raw.trim().replace(/원$/,'').replace(/%$/,'').trim();
 if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))return null;
 const n=Number(s.replaceAll(',',''));return Number.isFinite(n)&&(percent?n>=0&&n<=100:whole(n))?n:null;
};

/** Exact downloaded historical search-term rows, not current rank observations.
 * Period and owning scope are supplied explicitly; they are never inferred from
 * a file name. Group rows cannot silently become product-specific performance. */
export function parseSearchTermCsv({csv,scope:owner,period:range}={}){
 if(typeof csv!=='string'||csv.length>5_000_000||!scope(owner)||!period(range))return fail('invalid_input');
 let table;try{table=csvRows(csv.replace(/^\uFEFF/,''));}catch{return fail('invalid_csv');}
 if(table.length<1||table.length>50001)return fail('invalid_row_count');
 const headers=table.shift().map(x=>x.trim().replace(/\s+/g,''));
 const required=['검색어','노출수','클릭수','총비용','직접전환율(%)'];
 if(new Set(headers).size!==headers.length||required.some(x=>!headers.includes(x)))return fail('invalid_headers');
 const positions=required.map(h=>headers.indexOf(h)),terms=[],seen=new Set();
 for(let i=0;i<table.length;i++){
  const row=table[i];if(row.length!==headers.length)return fail('invalid_columns',{row:i+2});
  const keyword=row[positions[0]].trim().normalize('NFC');
  if(!text(keyword,100))return fail('invalid_keyword',{row:i+2});
  if(seen.has(key(keyword)))return fail('duplicate_keyword',{row:i+2});
  seen.add(key(keyword));
  const [impressions,clicks,cost,directConversionRate]=positions.slice(1).map((p,j)=>numeric(row[p],{percent:j===3}));
  if([impressions,clicks,cost,directConversionRate].some(x=>x===null))return fail('invalid_metrics',{row:i+2});
  // Clicks may exceed impressions when attribution/aggregation crosses periods.
  terms.push({keyword,impressions,clicks,cost,directConversionRate});
 }
 return {ok:true,dataset:{scope:{connectionId:owner.connectionId,campaignId:owner.campaignId,groupId:owner.groupId,...(owner.productId?{productId:owner.productId}:{})},period:{from:range.from,to:range.to},source:'naver_search_term_csv',aggregation:'group',terms},rowCount:terms.length};
}

/** Deterministic impression-led recommendations. UI must not label these as
 * LLM generated. Recommendations never confirm keywords or change exclusions. */
export function recommendRepresentativeKeywords({datasets,groups,limit=5}={}){
 if(!Array.isArray(datasets)||!Array.isArray(groups)||!groups.length||groups.length>1000||datasets.length>1000||!Number.isSafeInteger(limit)||limit<1||limit>20||groups.some(g=>!scope(g))||new Set(groups.map(scopeKey)).size!==groups.length)return fail('invalid_input');
 const ranges=datasets.map(d=>d?.period);if(!ranges.length||ranges.some(p=>!period(p))||ranges.some(p=>!samePeriod(p,ranges[0])))return fail('period_mismatch');
 const byGroup=new Map();
 for(const d of datasets){
  if(!scope(d?.scope)||!groups.some(g=>scopeKey(g)===scopeKey(d.scope))||byGroup.has(scopeKey(d.scope))||!Array.isArray(d.terms)||d.terms.length>50000||d.source!=='naver_search_term_csv')return fail('invalid_dataset');
  const seen=new Set();
  for(const term of d.terms){if(!text(term?.keyword,100)||seen.has(key(term.keyword))||!whole(term.impressions)||!whole(term.clicks)||!whole(term.cost)||!Number.isFinite(term.directConversionRate)||term.directConversionRate<0||term.directConversionRate>100)return fail('invalid_dataset');seen.add(key(term.keyword));}
  byGroup.set(scopeKey(d.scope),d);
 }
 const assigned=[];const recommendations=groups.map(g=>{
  const dataset=byGroup.get(scopeKey(g));
  const exclusions=(Array.isArray(g.manualExclusions)?g.manualExclusions:[]).filter(e=>['EXACT','PHRASE'].includes(e?.matchType)&&text(e.keyword));
  const candidates=(dataset?.terms??[]).filter(t=>t.impressions>0&&!exclusions.some(e=>e.matchType==='EXACT'?key(e.keyword)===key(t.keyword):key(t.keyword).includes(key(e.keyword)))).sort((a,b)=>b.impressions-a.impressions||a.keyword.localeCompare(b.keyword,'ko')).slice(0,limit).map(t=>({keyword:t.keyword,impressions:t.impressions,clicks:t.clicks,cost:t.cost,directConversionRate:t.directConversionRate,reason:'highest_observed_impressions',requiresRelevanceReview:true}));
  const suggested=candidates.find(c=>!assigned.some(a=>key(a.keyword)===key(c.keyword)&&!disjoint(a.group,g)));
  if(suggested)assigned.push({keyword:suggested.keyword,group:g});
  return {scope:{connectionId:g.connectionId,campaignId:g.campaignId,groupId:g.groupId},status:!dataset?'missing_data':!candidates.length?'no_eligible_terms':!suggested?'assignment_conflict':'suggested',candidates,suggestedKeyword:suggested?.keyword??null,requiresHumanConfirmation:true,selectionMethod:'observed_impressions_desc',period:{from:ranges[0].from,to:ranges[0].to}};
 });
 return {ok:true,recommendations,execution:'disabled',note:'Group order is explicit priority; unassigned duplicate candidates require user review.'};
}

/** Return a plan only. Executor must recheck confirmed active settings and all
 * provider state before each mutation. Manual and foreign managed rows survive. */
export function planCrossExclusions({groups,assignments}={}){
 if(!Array.isArray(groups)||!groups.length||groups.length>1000||groups.some(g=>!scope(g)||!Array.isArray(g.exclusions))||new Set(groups.map(scopeKey)).size!==groups.length||!Array.isArray(assignments)||assignments.length!==groups.length)return fail('invalid_input');
 const selected=new Map();
 for(const a of assignments){if(!scope(a)||a.confirmed!==true||!text(a.keyword,100)||!text(a.profileId,100)||!whole(a.profileRevision)||a.profileRevision<1||selected.has(scopeKey(a))||!groups.some(g=>scopeKey(g)===scopeKey(a)))return fail('unconfirmed_assignment');selected.set(scopeKey(a),a);}
 const conflicts=[],plans=[];
 for(const g of groups){
  const own=selected.get(scopeKey(g)),others=groups.filter(h=>scopeKey(h)!==scopeKey(g)&&h.connectionId===g.connectionId&&h.campaignId===g.campaignId&&!disjoint(g,h));
  for(const h of others){const other=selected.get(scopeKey(h));if(key(own.keyword)===key(other.keyword))conflicts.push({groupId:g.groupId,otherGroupId:h.groupId,reason:'duplicate_representative_keyword'});}
  const desired=[...new Map(others.map(h=>{const a=selected.get(scopeKey(h));return [key(a.keyword),{keyword:a.keyword,matchType:'EXACT',managedBy:'representative_keyword_plan',sourceGroupId:h.groupId,sourceProfileId:a.profileId,sourceProfileRevision:a.profileRevision}];})).values()];
  if(g.exclusions.some(e=>!text(e?.keyword,100)||!['EXACT','PHRASE'].includes(e.matchType)))return fail('invalid_exclusions');
  if(g.exclusions.some(e=>e.managedBy!=='representative_keyword_plan'&&(e.matchType==='EXACT'?key(e.keyword)===key(own.keyword):key(own.keyword).includes(key(e.keyword)))))conflicts.push({groupId:g.groupId,reason:'representative_blocked_by_existing_exclusion'});
  const preserve=g.exclusions.filter(e=>e.managedBy!=='representative_keyword_plan');
  const managed=g.exclusions.filter(e=>e.managedBy==='representative_keyword_plan');
  const add=desired.filter(d=>!g.exclusions.some(e=>e.matchType==='EXACT'&&key(e.keyword)===key(d.keyword)));
  const remove=managed.filter(e=>!desired.some(d=>key(d.keyword)===key(e.keyword)&&d.matchType===e.matchType));
  const effective=[...preserve,...managed.filter(e=>!remove.includes(e)),...add];
  if(effective.length>70)conflicts.push({groupId:g.groupId,reason:'exclusion_limit_exceeded'});
  plans.push({scope:{connectionId:g.connectionId,campaignId:g.campaignId,groupId:g.groupId},profileId:own.profileId,profileRevision:own.profileRevision,add,remove,preserve,desired});
 }
 return {ok:true,status:conflicts.length?'blocked':'ready_for_review',plans,conflicts,execution:'disabled'};
}

/** This is structural validation, not a collector attestation. Only the trusted
 * collector may supply observations. Same product alone is not group identity. */
export function validateRankObservation({observation:o,expected:e,nowMs,maxAgeMs=120000,allowBoundedAbsence=false}={}){
 if(!scope(e)||!id(e.productId,'nad')||!text(e.keyword,100)||!['PC','MOBILE'].includes(e.device)||!['INTEGRATED_SEARCH','SHOPPING_SEARCH'].includes(e.surface)||!whole(nowMs)||!whole(maxAgeMs)||maxAgeMs===0||maxAgeMs>300000)return fail('invalid_input');
 if(!object(o)||!['observed','not_found','unavailable'].includes(o.status))return fail('unavailable');
 if(o.status==='unavailable')return fail('unavailable');
 if(!whole(o.observedAtMs)||o.observedAtMs>nowMs||nowMs-o.observedAtMs>maxAgeMs)return fail('stale');
 for(const field of ['connectionId','campaignId','groupId','productId','device','surface'])if(o[field]!==e[field])return fail('scope_mismatch');
 if(!text(o.keyword,100)||key(o.keyword)!==key(e.keyword))return fail('scope_mismatch');
 if(o.placement!=='AD'||o.groupAttribution!=='exact_ad_id'||!text(o.collectorId,100))return fail('ambiguous_group_attribution');
 if(o.status==='not_found'){
  if(!allowBoundedAbsence)return fail('not_found');
  if(o.rank!=null||o.coverage!=='rendered_dom_only'||o.complete!==false||e.device!=='PC'||e.surface!=='SHOPPING_SEARCH'||!Number.isSafeInteger(o.searchedThroughRank)||o.searchedThroughRank<1||o.searchedThroughRank>100)return fail('unverified_absence');
  return {ok:true,status:'not_found',searchedThroughRank:o.searchedThroughRank,observedAtMs:o.observedAtMs};
 }
 if(!Number.isSafeInteger(o.rank)||o.rank<1||o.rank>100||!Number.isSafeInteger(o.searchedThroughRank)||o.searchedThroughRank<o.rank||o.searchedThroughRank>100)return fail('invalid_rank');
 return {ok:true,status:'observed',rank:o.rank,observedAtMs:o.observedAtMs};
}

/** Pure bid proposal; never a provider write or authorization. Requires two
 * distinct fresh observations on the same side of target and a settled prior bid. */
export function calculateObservedRankBid({observations,expected,nowMs,currentBid,minBid=50,maxBid,maxChange,targetRank,lastChangedAtMs,cooldownMs=60000,eligible=false}={}){
 const unchanged=reason=>({status:'held',reason,proposedBid:currentBid,execution:'disabled',rankGuaranteed:false});
 const amount=x=>whole(x)&&x>=50&&x<=100000&&x%10===0;
 if(!amount(currentBid)||!amount(minBid)||!amount(maxBid)||minBid>maxBid||currentBid<minBid||currentBid>maxBid||!whole(maxChange)||maxChange<10||maxChange>100000||maxChange%10!==0||!Number.isSafeInteger(targetRank)||targetRank<1||targetRank>100||!whole(nowMs)||!whole(cooldownMs)||cooldownMs<30000||cooldownMs>3600000||!whole(lastChangedAtMs)||lastChangedAtMs>nowMs)return unchanged('invalid_input');
 if(eligible!==true)return unchanged('not_eligible');
 if(nowMs-lastChangedAtMs<cooldownMs)return unchanged('cooldown');
 if(!Array.isArray(observations)||observations.length<2)return unchanged('insufficient_observations');
 const samples=observations.slice(-2).map(observation=>validateRankObservation({observation,expected,nowMs,allowBoundedAbsence:true}));
 const invalid=samples.find(x=>!x.ok);if(invalid)return unchanged(invalid.reason);
 if(samples[0].observedAtMs>=samples[1].observedAtMs||samples[0].observedAtMs<lastChangedAtMs+cooldownMs)return unchanged('unsettled_observations');
 // Two independently timed scans of the verified contiguous prefix establish
 // absence from the target range, not a synthetic position outside that range.
 const boundedAbsence=samples.every(x=>x.status==='not_found'&&x.searchedThroughRank>=targetRank);
 const direction=boundedAbsence||samples.every(x=>x.status==='observed'&&x.rank>targetRank)?1:samples.every(x=>x.status==='observed'&&x.rank<targetRank)?-1:0;
 const proposedBid=Math.max(minBid,Math.min(maxBid,currentBid+direction*maxChange));
 return {status:proposedBid===currentBid?'held':'proposed',reason:direction===0?'target_or_unstable':proposedBid===currentBid?'bid_limit':boundedAbsence?'consistent_bounded_absence':'consistent_observed_rank',proposedBid,execution:'disabled',rankGuaranteed:false};
}

/** A switch alone cannot establish serving. ON_AIR means observed eligibility,
 * not an impression and not a guarantee that an auction will show the ad. */
export function deriveAdvertisingStatus({campaign,group,ad,observedAtMs,nowMs,maxAgeMs=120000}={}){
 if(!whole(observedAtMs)||!whole(nowMs)||!whole(maxAgeMs)||maxAgeMs===0||observedAtMs>nowMs||nowMs-observedAtMs>maxAgeMs)return {status:'CHECK_REQUIRED',reason:'stale_or_missing_observation',impressionConfirmed:false};
 if(![campaign,group,ad].every(object))return {status:'CHECK_REQUIRED',reason:'missing_state',impressionConfirmed:false};
 const stops=[['campaign_off',campaign.enabled],['outside_campaign_period',campaign.withinPeriod],['group_off',group.enabled],['ad_off',ad.enabled],['ad_ineligible',ad.eligible]];
 const stop=stops.find(([,enabled])=>enabled===false);
 if(stop)return {status:'OFF_AIR',reason:stop[0],impressionConfirmed:false};
 const budget=[campaign.budgetState,group.budgetState];
 if(budget.includes('exhausted'))return {status:'OFF_AIR',reason:'budget_exhausted',impressionConfirmed:false};
 if(stops.some(([,enabled])=>enabled!==true)||budget.some(s=>!['available','not_used'].includes(s)))return {status:'CHECK_REQUIRED',reason:'unverified_state',impressionConfirmed:false};
 return {status:'ON_AIR',reason:'eligible_observed',impressionConfirmed:false,observedAtMs};
}

/** Export only whitelisted operational fields. No credentials, raw errors or
 * arbitrary nested provider data are copied to an agent's report folders. */
export function buildSupervisorReport({connectionId,companyName,nowMs,groups=[]}={}){
 if(!uuid(connectionId)||!text(companyName,120)||!whole(nowMs)||nowMs>8640000000000000-32400000||!Array.isArray(groups)||groups.length>1000)return fail('invalid_input');
 const day=new Date(nowMs+32400000).toISOString().slice(0,10);
 const companyLabel=companyName.replace(/[<>:"/\\|?*.\u0000-\u001f]/g,'_').replace(/[ .]+$/g,'').slice(0,60)||'업체';
 const reportGroups=[];
 for(const g of groups){
  if(!scope(g)||g.connectionId!==connectionId||!text(g.name,120)||!['running','scheduled','stopped','error','unknown'].includes(g.automationStatus))return fail('invalid_group');
  const advertising=deriveAdvertisingStatus({...g.advertising,nowMs});
  reportGroups.push({groupId:g.groupId,campaignId:g.campaignId,name:g.name,profileId:text(g.profileId,100)?g.profileId:null,profileRevision:whole(g.profileRevision)?g.profileRevision:null,automationStatus:g.automationStatus,advertisingStatus:advertising.status,reason:advertising.reason,keyword:text(g.keyword,100)?g.keyword:null,currentBid:whole(g.currentBid)?g.currentBid:null,reportedSpend:whole(g.reportedSpend)?g.reportedSpend:null,metricsObservedAtMs:whole(g.metricsObservedAtMs)&&g.metricsObservedAtMs<=nowMs?g.metricsObservedAtMs:null});
 }
 const report={version:1,connectionId,companyName,timezone:'Asia/Seoul',generatedAtMs:nowMs,day,groups:reportGroups,alerts:reportGroups.filter(g=>g.automationStatus==='error'||g.advertisingStatus==='CHECK_REQUIRED'||g.automationStatus==='running'&&g.advertisingStatus!=='ON_AIR').map(g=>({groupId:g.groupId,reason:g.reason}))};
 return {ok:true,relativePath:`${companyLabel}_${connectionId}/보고서/일간/${day}.json`,report};
}
