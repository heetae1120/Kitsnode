import {timeStartStep} from './autobid-start-timing.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {authorizePersistentConnection} from './autobid-admin-postgres-store.mjs';
import {planCrossExclusions} from './autobid-keyword-operations.mjs';
import {crossExclusionPlanHash} from './autobid-cross-exclusion-provider.mjs';
import {crossExclusionPrivateClient} from './autobid-cross-exclusion-private-data.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=x=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/.test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x)),hash=x=>createHash('sha256').update(json(x)).digest('hex'),same=(a,b)=>json(a)===json(b);
const rowKey=r=>`${r.type??(r.matchType==='EXACT'?1:2)}:${r.keyword.normalize('NFC').toUpperCase()}`;
const semantic=rows=>rows.map(r=>({keyword:r.keyword,type:r.type??(r.matchType==='EXACT'?1:2)})).sort((a,b)=>rowKey(a).localeCompare(rowKey(b),'en'));
const rowHash=rows=>hash(semantic(rows));
const validRows=x=>Array.isArray(x)&&x.length<=70&&x.every(r=>r&&text(r.keyword)&&['EXACT','PHRASE'].includes(r.matchType))&&new Set(x.map(rowKey)).size===x.length;
const validOwned=x=>validRows(x)&&x.every(r=>r.matchType==='EXACT');
const validScope=x=>uuid(x?.connectionId)&&id(x.campaignId,'cmp');
const validGroups=x=>Array.isArray(x)&&x.length>0&&x.length<=70&&x.every(g=>id(g?.groupId,'grp')&&id(g.productId,'nad')&&Object.keys(g).length===2)&&new Set(x.map(g=>g.groupId)).size===x.length;
const contextValid=x=>validScope(x)&&uuid(x?.operationId)&&uuid(x.planId)&&Number.isSafeInteger(x.planVersion)&&x.planVersion>0&&hex(x.planHash);
const fail=reason=>({ok:false,reason});
const copy=x=>{try{return {...structuredClone({...x,signal:undefined}),signal:x?.signal};}catch{return null;}};
const baseBinding=c=>({ownerId:c.owner_id,connectionId:c.id,customerId:String(c.customer_id),adAccountId:String(c.ad_account_id),connectionRevision:Number(c.revision),connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,authorityGeneration:c.authority_generation,readAllowed:c.read_allowed===true,writeAllowed:c.write_allowed===true,automationRunning:false});
const scopeLock=(db,x)=>db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['cross-exclusions:'+x.connectionId+':'+x.campaignId]);
const groupReferences=plan=>plan.groups.map(g=>({groupId:g.groupId,productId:g.profileProductId}));

function deriveSteps(plan,snapshots){
 const steps=[];
 for(const g of plan.groups){
  const initial=snapshots[g.groupId],owned=new Set(g.managedRows.map(rowKey)),manual=initial.filter(r=>!owned.has(rowKey(r)));
  const desired=[...g.desiredManaged,...(g.directAdd?[g.directAdd]:[])];
  const union=[...initial,...desired.filter(r=>!initial.some(p=>rowKey(p)===rowKey(r)))];
  const final=[...manual,...desired.filter(r=>!manual.some(p=>rowKey(p)===rowKey(r)))];
  if(union.length>70||final.length>70)throw Error('exclusion_limit');
  if(rowHash(initial)!==rowHash(union))steps.push({stepId:`add:${g.groupId}`,groupId:g.groupId,targetId:g.expectedTargetId,phase:'add',expectedRowsHash:rowHash(initial),desiredRowsHash:rowHash(union),desiredRows:union});
  if(rowHash(union)!==rowHash(final))steps.push({stepId:`remove:${g.groupId}`,groupId:g.groupId,targetId:g.expectedTargetId,phase:'remove',expectedRowsHash:rowHash(union),desiredRowsHash:rowHash(final),desiredRows:final});
 }
 return steps.sort((a,b)=>(a.phase==='add'?0:1)-(b.phase==='add'?0:1));
}
const stepPublic=s=>Object.fromEntries(['stepId','groupId','targetId','phase','expectedRowsHash','desiredRowsHash'].map(k=>[k,s[k]]));

/** Private durable plans and ownership; no provider writes occur here. The
 * optional callbacks are trusted server code, not renderer claims. Cohort
 * verification MUST inspect the real exact ad->shopping product mapping. */
export function createAutobidCrossExclusionStore({enabled=false,pool,trustedAdminActorId,readGroup,resolveCohort,resolveCurrentProfiles,resolveBinding:externalBinding,now=Date.now,planTtlMs=900000}={}){
 const off=async()=>fail('disabled');
 const cohortRead=(...args)=>timeStartStep('cohort_verify',()=>resolveCohort(...args));
 const groupRead=(...args)=>timeStartStep('cross_group_read',()=>readGroup(...args));
 if(enabled!==true)return Object.freeze({inspect:off,preview:off,prepare:off,confirm:off,read:off,resolvePlan:off,resolveBinding:async()=>null,verifyAppliedProfile:off,journal:Object.freeze({reserve:off,consume:off,finishStep:off,finish:off})});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||![readGroup,resolveCohort,now].every(f=>typeof f==='function')||resolveCurrentProfiles!==undefined&&typeof resolveCurrentProfiles!=='function'||externalBinding!==undefined&&typeof externalBinding!=='function'||!Number.isInteger(planTtlMs)||planTtlMs<60000||planTtlMs>900000)throw TypeError('invalid_dependencies');
 async function transaction(x,capability,work){
  let db,begun=false,committing=false;
  try{
   if(!x||!validScope(x)||!uuid(x.actor?.id)||x.actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!uuid(x.actor.sessionId)||!Number.isSafeInteger(x.actor.expiresAtMs)||now()>=x.actor.expiresAtMs||x.signal?.aborted)return null;
   const client=await pool.connect();db={query:(...args)=>timeStartStep('cross_db',()=>client.query(...args)),release:(...args)=>client.release(...args)};await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
   const c=await authorizePersistentConnection(db,{actor:x.actor,connectionId:x.connectionId,capability,trustedAdminActorId});if(!c)throw Error('unauthorized');await scopeLock(db,x);
   const result=await work(crossExclusionPrivateClient(db,x,capability),c);if(!result||x.signal?.aborted||now()>=x.actor.expiresAtMs)throw Error('expired');
   const final=(await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active, ($4::boolean OR EXISTS(SELECT 1 FROM kitsnode_autobid_admin.connections WHERE id=$5 AND active AND delegation_expires_at>clock_timestamp() AND connection_generation=$6 AND delegation_generation=$7)) AS current',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,capability==='stop',c.id,c.connection_generation,c.delegation_generation])).rows[0];
   if(final?.active!==true||final.current!==true||x.signal?.aborted||now()>=x.actor.expiresAtMs)throw Error('expired');
   committing=true;await db.query('COMMIT');begun=false;return result;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}finally{db?.release(begun?Error('cross_exclusion_transaction_unconfirmed'):undefined);}
 }
 async function profiles(db,c,x,requested,readOnly=false){
  let refs=requested;
  if(!refs){const overview=(await db.query('SELECT kitsnode_autobid_admin.advertising_profiles($1,$2,$3,$4::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,json({action:'overview',connectionId:x.connectionId})])).rows[0]?.value;if(overview?.ok!==true)return null;refs=overview.items.filter(p=>p.selected&&p.campaignId===x.campaignId&&(!x.groupId||p.groupId===x.groupId)).map(p=>({groupId:p.groupId,productId:p.productId}));}
  if(!validGroups(refs))return null;
  const found=[],ordered=[...refs].sort((a,b)=>a.groupId.localeCompare(b.groupId));
  const rows=(await db.query("SELECT kitsnode_autobid_admin.cross_exclusion_group_state($1,$2,$3,$4,$5,r.item->>'groupId',r.item->>'productId') AS value FROM jsonb_array_elements($6::jsonb) WITH ORDINALITY AS r(item,n) ORDER BY r.n",[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,x.connectionId,x.campaignId,json(ordered)])).rows;
  if(rows.length!==ordered.length)return null;
  for(const row of rows){
   const p=row.value;
   if(p?.ok!==true||(readOnly?typeof p.automationRunning!=='boolean':p.automationRunning!==false)||!uuid(p.profileId)||!Number.isSafeInteger(p.profileRevision)||p.profileRevision<1||!text(p.representativeKeyword))return null;found.push(p);
  }
  if(resolveCurrentProfiles){const verified=await resolveCurrentProfiles({actor:x.actor,connectionId:x.connectionId,campaignId:x.campaignId,groups:refs},{db,binding:baseBinding(c)});if(verified?.ok!==true||!same(verified.profiles,found))return null;}
  return found;
 }
 const ownership=async(db,c,x,groupId)=>{const row=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=$1 AND delegation_generation=$2 AND campaign_id=$3 AND group_id=$4 FOR UPDATE',[x.connectionId,c.delegation_generation,x.campaignId,groupId])).rows[0];if(row&&!validOwned(row.managed_rows))throw Error('invalid_ownership');return row;};
 async function selectedMembership(db,x){const overview=(await db.query('SELECT kitsnode_autobid_admin.advertising_profiles($1,$2,$3,$4::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,json({action:'overview',connectionId:x.connectionId})])).rows[0]?.value;if(overview?.ok!==true)return null;const peers=overview.items.filter(p=>p.selected&&p.campaignId===x.campaignId).map(p=>({groupId:p.groupId,productId:p.productId,profileId:p.id,profileRevision:p.revision})).sort((a,b)=>a.groupId.localeCompare(b.groupId));return peers.length<=70?peers:null;}
 const planRow=async(db,x)=>{const row=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE id=$1 AND connection_id=$2 AND campaign_id=$3 FOR UPDATE',[x.planId,x.connectionId,x.campaignId])).rows[0];return row&&row.actor_id===x.actor.id&&row.session_id===x.actor.sessionId?row:null;};
 async function currentPlan(db,c,x,{allowConsumed=false,requireConfirmed=true}={}){
  const row=await planRow(db,x);if(!row||row.version!==String(x.planVersion)&&Number(row.version)!==x.planVersion||row.plan_hash!==x.planHash||row.expires_at_ms<=now()||requireConfirmed&&row.state!=='confirmed'||crossExclusionPlanHash(row.plan)!==row.plan_hash||row.cohort_proof.verifiedUntilMs<=now())return null;
  if(!Array.isArray(row.cohort_proof.selectedPeers)||!same(row.cohort_proof.selectedPeers,await selectedMembership(db,x)))return null;
  const selected=await profiles(db,c,x,groupReferences(row.plan));if(!selected||row.plan.groups.some(g=>{const p=selected.find(p=>p.groupId===g.groupId);return !p||p.profileId!==g.profileId||p.profileRevision!==g.profileRevision||p.representativeKeyword!==g.representativeKeyword;}))return null;
  for(const g of row.plan.groups){
   if(!same(row.bindings[g.groupId],baseBinding(c)))return null;
   const own=await ownership(db,c,x,g.groupId);if(!own||own.target_id!==g.expectedTargetId)return null;
   let applied=0,finished=[];if(allowConsumed){finished=(await db.query("SELECT phase FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND group_id=$2 AND state='applied' ORDER BY step_index",[x.operationId,g.groupId])).rows;applied=finished.length;}
   if(Number(own.revision)!==g.ownershipRevision+applied)return null;
   let expectedOwned=g.managedRows;if(finished.length){const manual=row.snapshots[g.groupId].filter(r=>!g.managedRows.some(p=>rowKey(p)===rowKey(r))),desired=g.desiredManaged.filter(r=>!manual.some(m=>rowKey(m)===rowKey(r)));expectedOwned=finished.at(-1).phase==='remove'?desired:[...new Map([...g.managedRows,...desired].map(r=>[rowKey(r),r])).values()];}
   if(rowHash(own.managed_rows)!==rowHash(expectedOwned))return null;
  }
  return row;
 }
 const present=row=>({ok:true,status:row.state==='prepared'?'review_required':row.state,planId:row.id,planVersion:Number(row.version),planHash:row.plan_hash,expiresAtMs:Number(row.expires_at_ms),groups:row.review});
 const read=async submitted=>{const x=copy(submitted);if(!x||!uuid(x.planId))return fail('invalid_input');return await transaction(x,'read',async db=>{const row=await planRow(db,x);return row?present(row):fail('not_found');})??fail('unavailable');};
 const prepare=async (submitted,preview=false,direct=false)=>{
  const x=copy(submitted);if(!x||!uuid(x.operationId)||!validGroups(x.groups))return fail('invalid_input');
  const directKeyword=direct?x.keyword:null;
  if(direct&&(!text(directKeyword)||directKeyword.normalize('NFC')!==directKeyword||x.groups.length!==1||x.anchorGroupId!==x.groups[0].groupId))return fail('invalid_input');
  // Proofs are reused only within this one prepare/preview and exact binding.
  const classified=new Map();let classificationBinding=null;
  const classifiedProof=(groups,binding)=>{
   if(!same(classificationBinding,binding))return null;
   const proofs=groups.map(g=>classified.get(g.groupId+':'+g.productId));
   if(proofs.some(p=>!p||p.verifiedUntilMs<=now()||p.verifiedUntilMs>now()+300000)||!proofs.length)return null;
   const first=proofs[0];if(proofs.some(p=>p.shoppingProductId!==first.shoppingProductId||p.mallProductId!==first.mallProductId))return null;
   return {...structuredClone(first),ads:proofs.flatMap(p=>structuredClone(p.ads)),verifiedUntilMs:Math.min(...proofs.map(p=>p.verifiedUntilMs))};
  };
  if(x.anchorGroupId!==undefined){
   if(!id(x.anchorGroupId,'grp')||!x.groups.some(g=>g.groupId===x.anchorGroupId))return fail('invalid_input');
   const context=await transaction(x,'write',async(db,c)=>({binding:baseBinding(c),peers:await selectedMembership(db,x)}));
   if(!context||!validGroups(context.peers?.map(({groupId,productId})=>({groupId,productId}))))return fail('profiles_unavailable');
   classificationBinding=context.binding;
   const identities=[];
   for(const g of context.peers){let proof;try{proof=await cohortRead({actor:x.actor,connectionId:x.connectionId,campaignId:x.campaignId,groups:[{groupId:g.groupId,productId:g.productId}],binding:context.binding},{signal:x.signal});}catch{return fail('cohort_unverified');}
    if(proof?.ok!==true||!numeric(proof.shoppingProductId)||!Number.isSafeInteger(proof.verifiedUntilMs)||proof.verifiedUntilMs<=now()||proof.verifiedUntilMs>now()+300000||!Array.isArray(proof.ads)||proof.ads.length!==1||proof.ads[0].groupId!==g.groupId||proof.ads[0].productId!==g.productId||proof.ads[0].shoppingProductId!==proof.shoppingProductId)return fail('cohort_unverified');
    classified.set(g.groupId+':'+g.productId,structuredClone(proof));
    identities.push({groupId:g.groupId,productId:g.productId,shoppingProductId:proof.shoppingProductId});
   }
   const anchor=identities.find(g=>g.groupId===x.anchorGroupId);if(!anchor)return fail('profiles_unavailable');
   x.groups=identities.filter(g=>g.shoppingProductId===anchor.shoppingProductId).map(({groupId,productId})=>({groupId,productId}));
  }
  const requestHash=hash({groups:x.groups,connectionId:x.connectionId,campaignId:x.campaignId,...(direct?{directKeyword,anchorGroupId:x.anchorGroupId}:{})});
  const initial=await transaction(x,'write',async(db,c)=>{
   const old=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE prepare_operation_id=$1 FOR UPDATE',[x.operationId])).rows[0];if(old)return old.actor_id===x.actor.id&&old.session_id===x.actor.sessionId&&old.connection_id===x.connectionId&&old.campaign_id===x.campaignId&&old.request_hash===requestHash?{replayed:present(old)}:fail('operation_conflict');
   const current=await profiles(db,c,x,x.groups),selectedPeers=await selectedMembership(db,x);if(!current||!selectedPeers)return fail('profiles_unavailable');const owned={};for(const g of x.groups){const own=await ownership(db,c,x,g.groupId);owned[g.groupId]=own?{targetId:own.target_id,revision:Number(own.revision),rows:own.managed_rows}:null;}return {ok:true,profiles:current,binding:baseBinding(c),owned,selectedPeers};
  });
  if(initial?.replayed)return initial.replayed;if(initial?.ok!==true)return initial??fail('unavailable');
  let proof;try{proof=classifiedProof(x.groups,initial.binding)??await cohortRead({actor:x.actor,connectionId:x.connectionId,campaignId:x.campaignId,groups:x.groups,binding:initial.binding},{signal:x.signal});}catch{return fail('cohort_unverified');}
  if(proof?.ok!==true||!numeric(proof.shoppingProductId)||!Number.isSafeInteger(proof.verifiedUntilMs)||proof.verifiedUntilMs<=now()||proof.verifiedUntilMs>now()+300000||!Array.isArray(proof.ads)||proof.ads.length!==x.groups.length||x.groups.some(g=>proof.ads.filter(a=>a.groupId===g.groupId&&a.productId===g.productId&&a.shoppingProductId===proof.shoppingProductId).length!==1))return fail('cohort_unverified');
  // Every selected campaign peer must be classified using exact provider IDs.
  // Leaving a checkbox unchecked cannot hide another configured same-product
  // group. Unknown identity blocks rather than assuming it is unrelated.
  for(const peer of initial.selectedPeers.filter(p=>!x.groups.some(g=>g.groupId===p.groupId))){
   let verified;try{verified=classifiedProof([{groupId:peer.groupId,productId:peer.productId}],initial.binding)??await cohortRead({actor:x.actor,connectionId:x.connectionId,campaignId:x.campaignId,groups:[{groupId:peer.groupId,productId:peer.productId}],binding:initial.binding},{signal:x.signal});}catch{return fail('cohort_unverified');}
   if(verified?.ok!==true||!numeric(verified.shoppingProductId)||!Number.isSafeInteger(verified.verifiedUntilMs)||verified.verifiedUntilMs<=now()||verified.verifiedUntilMs>now()+300000||!Array.isArray(verified.ads)||verified.ads.length!==1||verified.ads[0].groupId!==peer.groupId||verified.ads[0].productId!==peer.productId||verified.ads[0].shoppingProductId!==verified.shoppingProductId)return fail('cohort_unverified');
   if(verified.shoppingProductId===proof.shoppingProductId)return fail('cohort_incomplete');
   proof.verifiedUntilMs=Math.min(proof.verifiedUntilMs,verified.verifiedUntilMs);
  }
  const snapshots={},bindings={},groupsForPlan=[],planningGroups=[],assignments=[],enabledGroups=new Map();
  for(const selected of initial.profiles){
   let observed;try{observed=await groupRead({...x,groupId:selected.groupId},{signal:x.signal});}catch{return fail('provider_unavailable');}
   if(observed?.ok!==true||observed.connectionId!==x.connectionId||observed.campaignId!==x.campaignId||observed.groupId!==selected.groupId||(preview?typeof observed.groupStopped!=='boolean':observed.groupStopped!==true)||observed.automationRunning!==false||!id(observed.targetId,'tgt')||!hex(observed.fingerprint)||!validRows(observed.rows))return fail('group_not_stopped_or_unverified');
   enabledGroups.set(selected.groupId,!observed.groupStopped);
   const own=initial.owned[selected.groupId];if(own&&(own.targetId!==observed.targetId||own.rows.some(r=>!observed.rows.some(p=>rowKey(p)===rowKey(r)))))return fail('ownership_unverified');
   const ownedRows=own?.rows??[],ownedKeys=new Set(ownedRows.map(rowKey));
   const device=proof.ads.find(a=>a.groupId===selected.groupId);
   const devices=device.deviceScopeVerified===true&&Array.isArray(device.devices)&&device.devices.length>0&&device.devices.every(d=>['PC','MOBILE'].includes(d))?device.devices:['PC','MOBILE'];
   planningGroups.push({connectionId:x.connectionId,campaignId:x.campaignId,groupId:selected.groupId,devices,deviceScopeVerified:device.deviceScopeVerified===true,exclusions:observed.rows.map(r=>({...r,...(ownedKeys.has(rowKey(r))?{managedBy:'representative_keyword_plan'}:{})}))});
   assignments.push({connectionId:x.connectionId,campaignId:x.campaignId,groupId:selected.groupId,keyword:selected.representativeKeyword,profileId:selected.profileId,profileRevision:selected.profileRevision,confirmed:true});
   snapshots[selected.groupId]=observed.rows.map(r=>({keyword:r.keyword,matchType:r.matchType}));bindings[selected.groupId]=initial.binding;
   groupsForPlan.push({groupId:selected.groupId,profileProductId:selected.productId,profileId:selected.profileId,profileRevision:selected.profileRevision,representativeKeyword:selected.representativeKeyword,expectedTargetId:observed.targetId,expectedSnapshotFingerprint:observed.fingerprint,ownershipRevision:own?.revision??0,ownershipVerified:true,managedRows:ownedRows,desiredManaged:[],devices,deviceScopeVerified:device.deviceScopeVerified===true});
  }
  const planned=planCrossExclusions({groups:planningGroups,assignments});if(planned.ok!==true||planned.status!=='ready_for_review')return {...fail('planning_conflict'),conflicts:planned.conflicts??[]};
  for(const g of groupsForPlan)g.desiredManaged=planned.plans.find(p=>p.scope.groupId===g.groupId).desired.map(r=>({keyword:r.keyword,matchType:'EXACT'}));
  if(direct){
   const target=groupsForPlan.find(g=>g.groupId===x.anchorGroupId);
   const directAdd={keyword:directKeyword,matchType:'EXACT'};
   if(rowKey(directAdd)===rowKey({keyword:target.representativeKeyword,matchType:'EXACT'}))return fail('direct_conflict');
   if(snapshots[target.groupId].some(r=>rowKey(r)===rowKey(directAdd)))return fail('direct_existing');
   // A direct request may add exactly one row. Do not use it to repair or
   // alter the existing cross-exclusion plan for this cohort.
   if(planned.plans.some(p=>p.add.length||p.remove.length))return fail('cross_plan_pending');
   target.directAdd=directAdd;
  }
  return await transaction(x,'write',async(db,c)=>{
   if(!same(initial.binding,baseBinding(c))||!same(initial.profiles,await profiles(db,c,x,x.groups))||!same(initial.selectedPeers,await selectedMembership(db,x)))return fail('state_changed');
   const nowMs=now();if(proof.verifiedUntilMs<=nowMs)return fail('cohort_unverified');
   if(preview)return {ok:true,status:'preview',expiresAtMs:Math.min(nowMs+planTtlMs,proof.verifiedUntilMs),groups:planned.plans.map(p=>{const g=initial.profiles.find(g=>g.groupId===p.scope.groupId);return {groupId:g.groupId,productId:g.productId,profileId:g.profileId,profileRevision:g.profileRevision,profileName:g.name,representativeKeyword:g.representativeKeyword,groupEnabled:enabledGroups.get(g.groupId),add:p.add,remove:p.remove,preserve:p.preserve};})};
   for(const g of groupsForPlan){const own=await ownership(db,c,x,g.groupId);if(own?Number(own.revision)!==g.ownershipRevision||own.target_id!==g.expectedTargetId||!same(own.managed_rows,g.managedRows):g.ownershipRevision!==0||g.managedRows.length)return fail('ownership_changed');if(!own)await db.query("INSERT INTO kitsnode_autobid_admin.cross_exclusion_ownership(connection_id,delegation_generation,campaign_id,group_id,target_id,revision,managed_rows) VALUES($1,$2,$3,$4,$5,0,'[]')",[x.connectionId,c.delegation_generation,x.campaignId,g.groupId,g.expectedTargetId]);}
   const version=Number((await db.query('SELECT coalesce(max(version),0)+1 AS next FROM kitsnode_autobid_admin.cross_exclusion_plans WHERE connection_id=$1 AND campaign_id=$2',[x.connectionId,x.campaignId])).rows[0].next);
   const plan={id:randomUUID(),version,connectionId:x.connectionId,campaignId:x.campaignId,confirmed:true,productCohortVerified:true,shoppingProductId:proof.shoppingProductId,groups:groupsForPlan};const planHash=crossExclusionPlanHash(plan);if(!planHash)return fail('invalid_plan');
   try{deriveSteps(plan,snapshots);}catch{return fail('intermediate_exclusion_limit');}
   const review=planned.plans.map(p=>{
    const g=groupsForPlan.find(g=>g.groupId===p.scope.groupId);
    const reviewRows=rows=>rows.map(r=>({keyword:r.keyword,matchType:r.matchType}));
    return {groupId:p.scope.groupId,profileId:p.profileId,profileRevision:p.profileRevision,profileName:initial.profiles.find(g=>g.groupId===p.scope.groupId).name,representativeKeyword:g.representativeKeyword,
     add:g.directAdd?[g.directAdd]:reviewRows(p.add),remove:reviewRows(p.remove),preserve:direct?snapshots[g.groupId]:reviewRows(p.preserve)};
   });
   const row=(await db.query("INSERT INTO kitsnode_autobid_admin.cross_exclusion_plans(id,version,actor_id,session_id,connection_id,campaign_id,prepare_operation_id,request_hash,plan_hash,plan,snapshots,bindings,review,cohort_proof,state,expires_at_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,'prepared',$15) RETURNING *",[plan.id,version,x.actor.id,x.actor.sessionId,x.connectionId,x.campaignId,x.operationId,requestHash,planHash,json(plan),json(snapshots),json(bindings),json(review),json({shoppingProductId:proof.shoppingProductId,verifiedUntilMs:proof.verifiedUntilMs,selectedPeers:initial.selectedPeers}),Math.min(nowMs+planTtlMs,proof.verifiedUntilMs)])).rows[0];return present(row);
  })??fail('unavailable');
 };
 const confirm=async submitted=>{const x=copy(submitted);if(!x||!contextValid(x))return fail('invalid_input');return await transaction(x,'write',async(db,c)=>{const row=await currentPlan(db,c,x,{requireConfirmed:false});if(!row||!['prepared','confirmed'].includes(row.state))return fail('state_changed');if(row.state==='confirmed')return row.confirm_operation_id===x.operationId?present(row):fail('operation_conflict');await db.query("UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state='confirmed',confirm_operation_id=$2,confirmed_at=clock_timestamp() WHERE id=$1",[x.planId,x.operationId]);return {...present(row),status:'confirmed'};})??fail('unavailable');};
 const resolvePlan=async submitted=>{const x=copy(submitted);if(!x||!contextValid(x))return fail('invalid_input');return await transaction(x,'write',async(db,c)=>{const row=await currentPlan(db,c,x);return row?{ok:true,plan:row.plan}:fail('state_changed');})??fail('unavailable');};
 const resolveBinding=async submitted=>{const x=copy(submitted);if(!x||!id(x.groupId,'grp'))return null;return transaction(x,'read',async(db,c)=>{const selected=await profiles(db,c,x,undefined,x.readOnlySnapshot===true);if(!selected||selected.length!==1||selected[0].groupId!==x.groupId)return null;const b=baseBinding(c);if(externalBinding){const other=await externalBinding(x,{db,binding:b});if(!same(other,b))return null;}return b;});};
 async function appliedSnapshot(db,c,x){
  if((await db.query("SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=$1 AND campaign_id=$2 AND state IN('reserved','sending','unknown')",[x.connectionId,x.campaignId])).rows.length)return null;
  const row=(await db.query("SELECT p.*,i.operation_id AS applied_operation_id,(SELECT coalesce(jsonb_object_agg(s.group_id,s.n),'{}'::jsonb) FROM (SELECT group_id,count(*)::int AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=i.operation_id AND state='applied' GROUP BY group_id) s) AS applied_counts FROM kitsnode_autobid_admin.cross_exclusion_plans p JOIN kitsnode_autobid_admin.cross_exclusion_intents i ON i.plan_id=p.id WHERE p.connection_id=$1 AND p.campaign_id=$2 AND p.state='applied' AND i.state='applied' AND EXISTS(SELECT FROM jsonb_array_elements(p.plan->'groups') g WHERE g->>'groupId'=$3) ORDER BY p.version DESC,p.created_at DESC LIMIT 1 FOR UPDATE OF p,i",[x.connectionId,x.campaignId,x.groupId])).rows[0];
  if(!row||crossExclusionPlanHash(row.plan)!==row.plan_hash)return null;
  if(!Array.isArray(row.cohort_proof.selectedPeers)||!same(row.cohort_proof.selectedPeers,await selectedMembership(db,x)))return null;
  const g=row.plan.groups.find(g=>g.groupId===x.groupId);if(!g||g.profileProductId!==x.productId||g.profileId!==x.profileId||g.profileRevision!==x.profileRevision)return null;
  const selected=await profiles(db,c,x,[{groupId:x.groupId,productId:x.productId}]);if(!selected||selected[0].profileId!==x.profileId||selected[0].profileRevision!==x.profileRevision||selected[0].representativeKeyword!==g.representativeKeyword)return null;
  const overview=(await db.query('SELECT kitsnode_autobid_admin.advertising_profiles($1,$2,$3,$4::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,json({action:'overview',connectionId:x.connectionId})])).rows[0]?.value;if(overview?.ok!==true)return null;
  const ownState=[];
  for(const peer of row.plan.groups){
   const p=overview.items.find(p=>p.id===peer.profileId&&p.selected&&p.campaignId===x.campaignId&&p.groupId===peer.groupId&&p.productId===peer.profileProductId);if(!p||p.revision!==peer.profileRevision||p.representativeKeyword!==peer.representativeKeyword||!same(row.bindings[peer.groupId],baseBinding(c)))return null;
   const own=await ownership(db,c,x,peer.groupId),manual=row.snapshots[peer.groupId].filter(r=>!peer.managedRows.some(o=>rowKey(o)===rowKey(r))),desired=peer.desiredManaged.filter(r=>!manual.some(m=>rowKey(m)===rowKey(r)));
   if(!own||own.target_id!==peer.expectedTargetId||Number(own.revision)!==peer.ownershipRevision+(row.applied_counts[peer.groupId]??0)||rowHash(own.managed_rows)!==rowHash(desired))return null;ownState.push({groupId:peer.groupId,revision:Number(own.revision),rows:own.managed_rows});
  }
  const initial=row.snapshots[g.groupId],manual=initial.filter(r=>!g.managedRows.some(o=>rowKey(o)===rowKey(r))),final=[...manual,...g.desiredManaged.filter(r=>!manual.some(m=>rowKey(m)===rowKey(r))),...(g.directAdd?[g.directAdd]:[])],profile=overview.items.find(p=>p.id===g.profileId);
  return {row,group:g,profile,binding:baseBinding(c),ownState,finalHash:rowHash(final),signature:hash({planId:row.id,planHash:row.plan_hash,operationId:row.applied_operation_id,binding:baseBinding(c),ownState,profiles:row.plan.groups.map(g=>({id:g.profileId,revision:g.profileRevision,keyword:g.representativeKeyword}))})};
 }
 const verifyAppliedProfile=async submitted=>{
  const x=copy(submitted),unready=()=>fail('cross_exclusion_not_ready');if(!x||!id(x.groupId,'grp')||!id(x.productId,'nad')||!uuid(x.profileId)||!Number.isSafeInteger(x.profileRevision)||x.profileRevision<1)return unready();
  const before=await transaction(x,'read',(db,c)=>appliedSnapshot(db,c,x));if(!before)return unready();
  let remote;try{remote=await groupRead({...x},{signal:x.signal});}catch{return unready();}
  if(remote?.ok!==true||remote.connectionId!==x.connectionId||remote.campaignId!==x.campaignId||remote.groupId!==x.groupId||remote.targetId!==before.group.expectedTargetId||remote.automationRunning!==false||!validRows(remote.rows)||rowHash(remote.rows)!==before.finalHash||!hex(remote.fingerprint))return unready();
  return await transaction(x,'write',async(db,c)=>{
   const after=await appliedSnapshot(db,c,x);if(!after||after.signature!==before.signature)return unready();
   const own=after.ownState.find(g=>g.groupId===x.groupId);
   const value=(await db.query('SELECT kitsnode_autobid_admin.cross_exclusion_record_start($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,x.connectionId,x.groupId,x.productId,x.profileId,x.profileRevision,after.row.id,Number(after.row.version),after.row.plan_hash,json(after.binding),own.revision,after.finalHash,json(after.profile.settings)])).rows[0]?.value;
   return uuid(value)?{ok:true,planId:after.row.id,planVersion:Number(after.row.version),planHash:after.row.plan_hash,profileId:x.profileId,profileRevision:x.profileRevision,verifiedAtMs:now(),attestationId:value}:unready();
  })??unready();
 };
 const operationRow=async(db,x)=>{const row=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1 FOR UPDATE',[x.operationId])).rows[0];return row&&row.actor_id===x.actor.id&&row.session_id===x.actor.sessionId&&row.connection_id===x.connectionId&&row.campaign_id===x.campaignId&&row.plan_id===x.planId&&Number(row.plan_version)===x.planVersion&&row.plan_hash===x.planHash?row:null;};
 const stepMatches=(row,x)=>row&&row.step_id===x.stepId&&row.group_id===x.groupId&&row.target_id===x.targetId&&row.phase===x.phase&&row.expected_rows_hash===x.expectedRowsHash&&row.desired_rows_hash===x.desiredRowsHash;
 const journal={
  async reserve(submitted){const x=copy(submitted);if(!x||!contextValid(x))return fail('invalid_input');return await transaction(x,'write',async(db,c)=>{
   const row=await currentPlan(db,c,x);if(!row||!same(row.plan,x.plan))return fail('state_changed');const steps=deriveSteps(row.plan,row.snapshots);if(!same(steps.map(stepPublic),x.steps)||!same(row.plan.groups.map(g=>({groupId:g.groupId,binding:row.bindings[g.groupId]})),x.bindings))return fail('plan_mismatch');
   const previous=await operationRow(db,x);if(previous)return {ok:true,state:previous.state,replayed:true};if((await db.query('SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE operation_id=$1',[x.operationId])).rows.length)return fail('operation_conflict');
   if((await db.query("SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=$1 AND campaign_id=$2 AND state IN('reserved','sending','unknown')",[x.connectionId,x.campaignId])).rows.length)return fail('campaign_unresolved');
   await db.query("INSERT INTO kitsnode_autobid_admin.cross_exclusion_intents(operation_id,actor_id,session_id,connection_id,campaign_id,plan_id,plan_version,plan_hash,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'reserved')",[x.operationId,x.actor.id,x.actor.sessionId,x.connectionId,x.campaignId,x.planId,x.planVersion,x.planHash]);
   for(const [index,s] of steps.entries())await db.query("INSERT INTO kitsnode_autobid_admin.cross_exclusion_steps(operation_id,step_id,step_index,group_id,target_id,phase,expected_rows_hash,desired_rows_hash,desired_rows,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'reserved')",[x.operationId,s.stepId,index,s.groupId,s.targetId,s.phase,s.expectedRowsHash,s.desiredRowsHash,json(s.desiredRows)]);
   return {ok:true,state:'reserved',replayed:false};
  })??fail('unavailable');},
  async consume(submitted){const x=copy(submitted);if(!x||!contextValid(x)||!hex(x.bodyHash))return fail('invalid_input');return await transaction(x,'write',async(db,c)=>{
   const row=await currentPlan(db,c,x,{allowConsumed:true}),op=await operationRow(db,x);if(!row||!op||!['reserved','sending'].includes(op.state)||!same(row.bindings[x.groupId],x.binding))return fail('state_changed');
   const step=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND step_id=$2 FOR UPDATE',[x.operationId,x.stepId])).rows[0];if(!stepMatches(step,x)||step.state!=='reserved'||(await db.query("SELECT step_id FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND step_index<$2 AND state<>'applied'",[x.operationId,step.step_index])).rows.length)return fail('step_unavailable');
   const b=x.body;if(!b||Object.keys(b).sort().join(',')!=='nccTargetId,ownerId,target,targetTp'||b.nccTargetId!==step.target_id||b.ownerId!==step.group_id||b.targetTp!=='RESTRICT_KEYWORD_TARGET'||!Array.isArray(b.target)||b.target.some(r=>!text(r?.keyword)||![1,2].includes(r.type)||Object.keys(r).some(k=>!['keyword','type','date'].includes(k))||r.date!==undefined&&(!Number.isSafeInteger(r.date)||r.date<0))||hash(b)!==x.bodyHash||rowHash(b.target)!==step.desired_rows_hash)return fail('body_mismatch');
   await db.query("UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='sending',body_hash=$3,body=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2",[x.operationId,x.stepId,x.bodyHash,json(b)]);await db.query("UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state='sending',updated_at=clock_timestamp() WHERE operation_id=$1",[x.operationId]);return {ok:true,consumed:true};
  })??fail('unavailable');},
  async finishStep(submitted){const x=copy(submitted);if(!x||!contextValid(x)||!['applied','unknown'].includes(x.outcome))return fail('invalid_input');return await transaction(x,'stop',async(db,c)=>{
   const op=await operationRow(db,x),row=await planRow(db,x);if(!op||!row||!['reserved','sending','unknown'].includes(op.state))return fail('operation_unavailable');const step=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND step_id=$2 FOR UPDATE',[x.operationId,x.stepId])).rows[0];if(!stepMatches(step,x)||step.state!=='sending')return fail('step_unavailable');
   if(x.outcome==='unknown'){await db.query("UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='unknown',updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2",[x.operationId,x.stepId]);return {ok:true};}
   if(!hex(x.observedFingerprint)||!validRows(x.observedRows)||rowHash(x.observedRows)!==step.desired_rows_hash)return fail('observation_mismatch');
   const g=row.plan.groups.find(g=>g.groupId===x.groupId),manual=row.snapshots[x.groupId].filter(r=>!g.managedRows.some(p=>rowKey(p)===rowKey(r)));
   const desired=g.desiredManaged.filter(r=>!manual.some(m=>rowKey(m)===rowKey(r))),owned=step.phase==='add'?[...new Map([...g.managedRows,...desired].map(r=>[rowKey(r),r])).values()]:desired;
   const previous=(await db.query('SELECT * FROM kitsnode_autobid_admin.cross_exclusion_ownership WHERE connection_id=$1 AND delegation_generation=$2 AND campaign_id=$3 AND group_id=$4 FOR UPDATE',[x.connectionId,row.bindings[x.groupId].delegationGeneration,x.campaignId,x.groupId])).rows[0];const applied=(await db.query("SELECT count(*)::int AS n FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1 AND group_id=$2 AND state='applied'",[x.operationId,x.groupId])).rows[0].n;
   if(!previous||Number(previous.revision)!==g.ownershipRevision+applied)return fail('ownership_changed');
   await db.query('UPDATE kitsnode_autobid_admin.cross_exclusion_ownership SET managed_rows=$5::jsonb,revision=revision+1,last_plan_id=$6,last_operation_id=$7,updated_at=clock_timestamp() WHERE connection_id=$1 AND delegation_generation=$2 AND campaign_id=$3 AND group_id=$4',[x.connectionId,row.bindings[x.groupId].delegationGeneration,x.campaignId,x.groupId,json(owned),x.planId,x.operationId]);
   await db.query("UPDATE kitsnode_autobid_admin.cross_exclusion_steps SET state='applied',observed_fingerprint=$3,observed_rows=$4::jsonb,updated_at=clock_timestamp() WHERE operation_id=$1 AND step_id=$2",[x.operationId,x.stepId,x.observedFingerprint,json(x.observedRows)]);return {ok:true};
  })??fail('unavailable');},
  async finish(submitted){const x=copy(submitted);if(!x||!contextValid(x)||!['applied','unknown','blocked'].includes(x.outcome))return fail('invalid_input');return await transaction(x,'stop',async db=>{
   const op=await operationRow(db,x);if(!op)return fail('operation_unavailable');if(!['reserved','sending'].includes(op.state))return op.state===x.outcome?{ok:true,replayed:true}:fail('operation_conflict');
   const steps=(await db.query('SELECT state FROM kitsnode_autobid_admin.cross_exclusion_steps WHERE operation_id=$1',[x.operationId])).rows;
   if(x.outcome==='applied'&&steps.some(s=>s.state!=='applied')||x.outcome==='blocked'&&steps.some(s=>s.state!=='reserved'))return fail('steps_unresolved');
   await db.query('UPDATE kitsnode_autobid_admin.cross_exclusion_intents SET state=$2,updated_at=clock_timestamp() WHERE operation_id=$1',[x.operationId,x.outcome]);await db.query('UPDATE kitsnode_autobid_admin.cross_exclusion_plans SET state=$2 WHERE id=$1',[x.planId,x.outcome]);return {ok:true};
  })??fail('unavailable');}
 };
 const inspect=async submitted=>{
  const x=copy(submitted);if(!x||!validGroups(x.groups))return fail('invalid_input');
  const initial=await transaction(x,'read',async(db,c)=>({profiles:await profiles(db,c,x,x.groups,true),binding:baseBinding(c)}));
  if(!initial?.profiles)return fail('profiles_unavailable');const groups=[];
  for(const p of initial.profiles){let snapshot;try{snapshot=await groupRead({...x,groupId:p.groupId,readOnlySnapshot:true},{signal:x.signal});}catch{return fail('provider_unavailable');}
   if(snapshot?.ok!==true||snapshot.connectionId!==x.connectionId||snapshot.campaignId!==x.campaignId||snapshot.groupId!==p.groupId||!validRows(snapshot.rows))return fail('provider_unavailable');
   groups.push({groupId:p.groupId,productId:p.productId,profileId:p.profileId,profileRevision:p.profileRevision,profileName:p.name,representativeKeyword:p.representativeKeyword,rows:snapshot.rows});
  }
  return await transaction(x,'read',async(db,c)=>same(initial.binding,baseBinding(c))&&same(initial.profiles,await profiles(db,c,x,x.groups,true))?{ok:true,status:'inspection',observedAtMs:now(),groups}:fail('state_changed'))??fail('unavailable');
 };
 return Object.freeze({inspect,preview:submitted=>prepare(submitted,true),prepare_direct:submitted=>prepare(submitted,false,true),prepare,confirm,read,resolvePlan,resolveBinding,verifyAppliedProfile,journal:Object.freeze(journal)});
}

const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x);
