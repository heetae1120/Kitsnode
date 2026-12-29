import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {authorizePersistentConnection,lockPersistentOwnerLifecycle} from './autobid-admin-postgres-store.mjs';

const S = 'kitsnode_autobid_execution';
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const integer = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const bid = x => integer(x,50,100000) && x%10===0;
const validId = (x,p) => typeof x==='string' && new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const safeN = x => {const n=Number(x);return Number.isSafeInteger(n)?n:null;};
const unresolved = "('claimed','sending','consumed','paused','unconfirmed')";
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const fingerprint=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const ruleSettings=r=>({connectionId:r.connection_id,customerId:r.customer_id,connectionGeneration:r.connection_generation,delegationGeneration:r.delegation_generation,adminRegistryVersion:Number(r.admin_registry_version),campaignId:r.campaign_id,groupId:r.group_id,productId:r.product_id,minBid:r.min_bid,maxBid:r.max_bid,maxChange:r.max_change,dailyBudgetWon:Number(r.daily_budget_won),windows:r.windows,singleWriterAgreement:r.single_writer_agreement});
const pairs = {
  applied:['verified_observation'], unchanged:['within_target'], paused:['external_change_detected'],
  unconfirmed:['authority_changed_after_intent','write_unconfirmed','verification_mismatch','verification_unavailable'],
  blocked:['claim_invalid','current_outside_bounds','authority_unverified','state_unverified','proposal_invalid','estimate_basis_unverified','control_changed','read_or_plan_unavailable','write_not_dispatched'],
};

// This store uses one connection→rule→attempt lock order for every state change.
// Credentials and HTTP transport are deliberately absent. Pool must connect as
// an internal least-privilege server role; no browser Data API grants are added.
export function createAutobidExecutionPostgresStore({pool,trustedAdminActorId,resolveActor,newId=randomUUID,maxLatenessMs=60000,reportedBudgetEnabled=false}={}) {
  if(typeof reportedBudgetEnabled!=='boolean'||typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof resolveActor!=='function'||typeof newId!=='function'||!integer(maxLatenessMs,1,599999)) throw new TypeError('invalid_dependencies');
  async function tx(fn) {
    const db=await pool.connect();
    try {await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='5s'");await db.query("SET LOCAL statement_timeout='10s'");const out=await fn(db);await db.query('COMMIT');return out;}
    catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}finally{db.release();}
  }
  async function clock(db) {
    const {rows:[r]}=await db.query("WITH current AS MATERIALIZED (SELECT clock_timestamp() AS value) SELECT floor(extract(epoch FROM value)*1000)::bigint AS ms, (value AT TIME ZONE 'Asia/Seoul')::date::text AS day FROM current");
    const ms=safeN(r.ms), local=new Date(ms+32400000);
    return {ms,day:r.day,weekday:(local.getUTCDay()+6)%7,minute:local.getUTCHours()*60+local.getUTCMinutes(),startMs:Date.parse(`${r.day}T00:00:00Z`)-32400000};
  }
  async function serviceAuthority(db) {
    const {rows:[registry]}=await db.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton FOR SHARE');
    const {rows:subjects}=await db.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects ORDER BY subject_id FOR SHARE');
    if(!registry?.ready||!subjects.some(v=>v.subject_id.toLowerCase()===trustedAdminActorId.toLowerCase()))return null;
    const {rows:[user]}=await db.query("SELECT id FROM auth.users WHERE id=$1 AND deleted_at IS NULL AND NOT coalesce(is_anonymous,false) AND aud='authenticated' AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR SHARE",[trustedAdminActorId]);
    return user?String(registry.version):null;
  }
  async function locked(db,ruleId,actor=null,capability='write',allowBlocked=false) {
    const {rows:[ref]}=await db.query(`SELECT r.connection_id,c.owner_id FROM ${S}.rules r JOIN kitsnode_autobid_admin.connections c ON c.id=r.connection_id WHERE r.id=$1`,[ruleId]);
    if(!ref)return null;
    let c,authority;
    if(actor)c=await authorizePersistentConnection(db,{actor,connectionId:ref.connection_id,capability,trustedAdminActorId});
    else {authority=await serviceAuthority(db);if(ref.owner_id===null?!allowBlocked:!await lockPersistentOwnerLifecycle(db,ref.owner_id,{allowBlocked}))return null;({rows:[c]}=await db.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[ref.connection_id]));}
    if(!c||c.owner_id!==ref.owner_id)return null;
    const {rows:[r]}=await db.query(`SELECT *,stop_day::text AS stop_date FROM ${S}.rules WHERE id=$1 AND connection_id=$2 FOR UPDATE`,[ruleId,c.id]);
    if(actor)authority=await serviceAuthority(db);
    const ownerActive=c.owner_id!==null&&await lockPersistentOwnerLifecycle(db,c.owner_id);
    return r?{r,c,authority,ownerActive}:null;
  }
  function identity(r,c,n) {
    return c.active===true&&c.read_allowed===true&&c.write_allowed===true&&Date.parse(c.delegation_expires_at)>n.ms&&
      c.customer_id===r.customer_id&&c.connection_generation===r.connection_generation&&c.delegation_generation===r.delegation_generation;
  }
  async function targetCurrent(db,r,c,n) {
    const {rows:[p]}=await db.query('SELECT * FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 FOR SHARE',[c.id,r.product_id]);
    return p?.active===true&&p.campaign_id===r.campaign_id&&p.group_id===r.group_id&&p.connection_generation===c.connection_generation&&p.delegation_generation===c.delegation_generation&&Date.parse(p.verified_until)>n.ms;
  }
  async function proofRefreshedForSlot(db,r,slot) {
    const {rows:[p]}=await db.query('SELECT verified_at FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2',[r.connection_id,r.product_id]);
    return p&&Date.parse(p.verified_at)>=slot;
  }
  async function approvalCurrent(db,r,n) {
    const {rows:[a]}=await db.query(`SELECT * FROM ${S}.rule_approvals WHERE rule_id=$1 AND active FOR SHARE`,[r.id]);
    return a?.active===true&&a.approved_by===trustedAdminActorId&&Number(a.rule_version)===Number(r.rule_version)&&a.connection_generation===r.connection_generation&&a.delegation_generation===r.delegation_generation&&a.settings_fingerprint===fingerprint(ruleSettings(r))&&Date.parse(a.expires_at)>n.ms;
  }
  async function spendEvidence(db,r,n,c) {
    const {rows:[e]}=reportedBudgetEnabled
      ?await db.query(`SELECT *,day_kst::text AS date FROM ${S}.reported_daily_spend WHERE connection_id=$1 AND product_id=$2`,[r.connection_id,r.product_id])
      :await db.query(`SELECT *,day_kst::text AS date FROM ${S}.spend WHERE rule_id=$1`,[r.id]);
    const common=e&&e.customer_id===r.customer_id&&e.product_id===r.product_id&&e.connection_generation===r.connection_generation&&e.delegation_generation===r.delegation_generation&&e.date===n.day&&safeN(e.observed_at_ms)<=n.ms;
    const valid=common&&(reportedBudgetEnabled
      ?c&&e.owner_id===c.owner_id&&e.ad_account_id===c.ad_account_id&&String(e.connection_revision)===String(c.revision)&&String(e.registry_version)===String(r.admin_registry_version)&&e.campaign_id===r.campaign_id&&e.group_id===r.group_id&&safeN(e.observed_at_ms)>=n.startMs
      :safeN(e.data_through_ms)>=n.startMs&&safeN(e.data_through_ms)<=safeN(e.observed_at_ms));
    return {e,valid:Boolean(valid)};
  }
  async function budget(db,r,n,c) {
    if(!r.running)return {allowed:false,reason:r.stop_reason||'stopped'};
    const {e,valid}=await spendEvidence(db,r,n,c);
    const reached=r.stop_date===n.day||Number(r.daily_budget_won)===0||(valid&&Number(e.spend_won)>=Number(r.daily_budget_won));
    if(reached){
      const {rows:[stopped]}=await db.query(`UPDATE ${S}.rules SET running=false,control_version=control_version+1,stop_reason='daily_budget_reached',stop_day=$2,updated_at=clock_timestamp() WHERE id=$1 RETURNING control_version`,[r.id,n.day]);
      await db.query(`INSERT INTO ${S}.warnings(rule_id,control_version,day_kst,reason) VALUES($1,$2,$3,'daily_budget_reached') ON CONFLICT DO NOTHING`,[r.id,stopped.control_version,n.day]);
      r.running=false;return {allowed:false,reason:'daily_budget_reached'};
    }
    return {allowed:Boolean(valid),reason:valid?'under_budget':'spend_unavailable',e};
  }
  async function eligible(db,x,expectedSlotMs=null) {
    if(!x)return null;const {r,c}=x;let n=await clock(db);
    const {rows:[gate]}=await db.query(`SELECT enabled FROM ${S}.gate WHERE singleton FOR SHARE`);
    if(!gate?.enabled||!r.running||!r.single_writer_agreement||!x.ownerActive||x.authority===null||String(r.admin_registry_version)!==x.authority||!identity(r,c,n)||!await targetCurrent(db,r,c,n)||!await approvalCurrent(db,r,n))return null;
    n=await clock(db);
    if(!identity(r,c,n)||!await targetCurrent(db,r,c,n)||!await approvalCurrent(db,r,n))return null;
    if(r.last_clock_ms!==null&&n.ms<Number(r.last_clock_ms)){
      await db.query(`UPDATE ${S}.rules SET running=false,control_version=control_version+1,stop_reason='clock_reversed' WHERE id=$1`,[r.id]);return null;
    }
    await db.query(`UPDATE ${S}.rules SET last_clock_ms=$2 WHERE id=$1`,[r.id,n.ms]);
    r.last_clock_ms=n.ms;
    const slot=Math.floor(n.ms/600000)*600000;
    if(!await proofRefreshedForSlot(db,r,slot))return null;
    if(expectedSlotMs!==null&&(expectedSlotMs!==slot||n.ms-expectedSlotMs>=maxLatenessMs))return null;
    if(!validTimeWindows(r.windows,r.min_bid,r.max_bid))return null;
    const w=r.windows.find(v=>v.day===n.weekday&&v.startMinute<=n.minute&&n.minute<v.endMinute);
    if(!w)return null;
    const b=await budget(db,r,n,c);if(!b.allowed)return null;
    return {...x,n,w,slot,start:n.startMs+w.startMinute*60000,end:n.startMs+w.endMinute*60000};
  }
  function claimMatches(a,x) {
    return a&&x&&a.rule_id===x.r.id&&Number(a.rule_version)===Number(x.r.rule_version)&&Number(a.control_version)===Number(x.r.control_version)&&a.customer_id===x.r.customer_id&&a.product_id===x.r.product_id&&a.connection_generation===x.r.connection_generation&&a.delegation_generation===x.r.delegation_generation&&Number(a.slot_ms)===x.slot&&Number(a.window_start_ms)===x.start&&Number(a.window_end_ms)===x.end&&a.window_max_bid===x.w.maxBid;
  }
  function inputClaimMatches(c,x) {
    return Boolean(c&&x&&c.ruleId===x.r.id&&c.ruleVersion===Number(x.r.rule_version)&&c.customerId===x.r.customer_id&&c.campaignId===x.r.campaign_id&&c.groupId===x.r.group_id&&c.productId===x.r.product_id&&c.connectionId===x.r.connection_id&&c.connectionGeneration===x.r.connection_generation&&c.delegationGeneration===x.r.delegation_generation);
  }
  function reconciliationContext(x,a) {
    if(!a||!['unconfirmed','paused'].includes(a.state)||!uuid(a.connection_id)||!validId(a.campaign_id,'cmp')||!validId(a.group_id,'grp')||a.connection_id!==x.c.id)return null;
    return {attemptId:a.id,attemptVersion:Number(a.attempt_version),priorState:a.state,priorReason:a.reason,
      ruleId:a.rule_id,attemptRuleVersion:Number(a.rule_version),currentRuleVersion:Number(x.r.rule_version),currentControlVersion:Number(x.r.control_version),
      connectionId:a.connection_id,customerId:a.customer_id,campaignId:a.campaign_id,groupId:a.group_id,productId:a.product_id,
      connectionGeneration:a.connection_generation,delegationGeneration:a.delegation_generation,
      currentConnectionRevision:Number(x.c.revision),currentConnectionGeneration:x.c.connection_generation,currentDelegationGeneration:x.c.delegation_generation,
      currentConnectionActive:x.c.active,currentReadAllowed:x.c.read_allowed,currentOwnerId:x.c.owner_id,currentOwnerActive:x.ownerActive,
      currentRuleConnectionGeneration:x.r.connection_generation,currentRuleDelegationGeneration:x.r.delegation_generation,
      adminRegistryVersion:x.authority};
  }
  const historicalBinding=c=>({attemptId:c.attemptId,ruleId:c.ruleId,connectionId:c.connectionId,customerId:c.customerId,campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration});
  return Object.freeze({
    async listDue({scheduledAtMs,cursor=null,limit}={}) {
      if(!integer(scheduledAtMs,0,Number.MAX_SAFE_INTEGER)||scheduledAtMs%600000||!integer(limit,1,100)||(cursor!==null&&!uuid(cursor)))throw new TypeError('invalid_context');
      return tx(async db=>{
        const n=await clock(db);if(Math.floor(n.ms/600000)*600000!==scheduledAtMs||n.ms-scheduledAtMs>=maxLatenessMs)return {slotMs:scheduledAtMs,items:[],nextCursor:null};
        const {rows}=await db.query(`SELECT id,rule_version FROM ${S}.rules WHERE running AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2`,[cursor,limit]);
        return {slotMs:scheduledAtMs,items:rows.map(r=>({ruleId:r.id,ruleVersion:Number(r.rule_version)})),nextCursor:rows.length===limit?rows.at(-1).id:null};
      });
    },
    async claim({ruleId,slotId,ruleVersion,expectedSlotMs}={}) {
      if(!uuid(ruleId)||!uuid(slotId)||!integer(ruleVersion,0,Number.MAX_SAFE_INTEGER)||!integer(expectedSlotMs,0,Number.MAX_SAFE_INTEGER)||expectedSlotMs%600000)return null;
      return tx(async db=>{
        const x=await eligible(db,await locked(db,ruleId),expectedSlotMs);if(!x||Number(x.r.rule_version)!==ruleVersion)return null;
        const {r,w}=x;if(!bid(r.confirmed_bid)||r.confirmed_bid<r.min_bid||r.confirmed_bid>w.maxBid)return null;
        const attemptId=newId();if(!uuid(attemptId))throw new TypeError('invalid_attempt_id');
        const {rowCount}=await db.query(`INSERT INTO ${S}.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,state,connection_id,campaign_id,group_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'claimed',$15,$16,$17) ON CONFLICT DO NOTHING`,[attemptId,ruleId,slotId,x.slot,ruleVersion,r.control_version,r.customer_id,r.product_id,r.connection_generation,r.delegation_generation,x.start,x.end,w.maxBid,r.confirmed_bid,r.connection_id,r.campaign_id,r.group_id]);
        if(!rowCount)return null;
        if(!await eligible(db,x,expectedSlotMs)){await db.query(`DELETE FROM ${S}.attempts WHERE id=$1`,[attemptId]);return null;}
        return {attemptId,ruleId,slotId,ruleVersion,slotMs:x.slot,connectionId:r.connection_id,connectionGeneration:r.connection_generation,delegationGeneration:r.delegation_generation,customerId:r.customer_id,campaignId:r.campaign_id,groupId:r.group_id,productId:r.product_id,confirmedBid:r.confirmed_bid,minBid:r.min_bid,maxBid:r.max_bid,maxChange:r.max_change,windowMaxBid:w.maxBid,windows:r.windows,windowStartsAtMs:x.start,windowEndsAtMs:x.end,singleWriterAgreement:true};
      });
    },
    async markSendingWithBudget(v={}) {
      v={...v};
      if(!uuid(v.ruleId)||!uuid(v.attemptId)||!uuid(v.slotId)||!integer(v.ruleVersion,0,Number.MAX_SAFE_INTEGER)||!bid(v.beforeBid)||!bid(v.proposedBid))return false;
      return tx(async db=>{
        let x=await eligible(db,await locked(db,v.ruleId));if(!x)return false;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 AND rule_id=$2 AND slot_id=$3 AND rule_version=$4 FOR UPDATE`,[v.attemptId,v.ruleId,v.slotId,v.ruleVersion]);
        if(v.status==='blocked'&&v.reason==='write_not_dispatched'){
          if(a?.state!=='blocked'||a.reason!=='write_not_dispatched')return null;
          const receipt=await db.query(`SELECT 1 FROM ${S}.observations WHERE event->>'event'='write_not_dispatched' AND event->>'attemptId'=$1 AND event->>'ruleId'=$2 LIMIT 1`,[v.attemptId,v.ruleId]);
          return receipt.rows.length?{recorded:true,status:v.status,reason:v.reason,controlState:x.r.running?'running':'stopped'}:null;
        }
        x=await eligible(db,x,Number(a?.slot_ms));if(!x)return false;
        if(!claimMatches(a,x)||a.state!=='claimed'||a.before_bid!==v.beforeBid||x.r.confirmed_bid!==v.beforeBid||v.proposedBid===v.beforeBid||v.proposedBid<x.r.min_bid||v.proposedBid>x.w.maxBid||Math.abs(v.proposedBid-v.beforeBid)>x.r.max_change||v.windowStartsAtMs!==x.start||v.windowEndsAtMs!==x.end||v.windowMaxBid!==x.w.maxBid)return false;
        await db.query(`UPDATE ${S}.attempts SET state='sending',proposed_bid=$2,attempt_version=attempt_version+1 WHERE id=$1`,[a.id,v.proposedBid]);return true;
      });
    },
    async consumeIntent(v={}) {
      v={...v};
      const attemptId=v.attemptId||v.intentId;if(!uuid(attemptId))return false;
      return tx(async db=>{
        const {rows:[ref]}=await db.query(`SELECT rule_id FROM ${S}.attempts WHERE id=$1`,[attemptId]);if(!ref)return false;
        let x=await eligible(db,await locked(db,ref.rule_id));if(!x)return false;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 FOR UPDATE`,[attemptId]);
        x=await eligible(db,x,Number(a?.slot_ms));if(!x)return false;
        if(!claimMatches(a,x)||a.state!=='sending'||v.customerId!==a.customer_id||v.targetId!==a.product_id||v.groupId!==x.r.group_id||v.expectedBid!==a.before_bid||v.desiredBid!==a.proposed_bid)return false;
        await db.query(`UPDATE ${S}.attempts SET state='consumed',attempt_version=attempt_version+1 WHERE id=$1`,[a.id]);return true;
      });
    },
    async resolveIntentBinding(v={}) {
      v={...v};if(!uuid(v.attemptId)||!uuid(v.ruleId))return null;
      return tx(async db=>{
        const x=await eligible(db,await locked(db,v.ruleId));if(!x)return null;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 AND rule_id=$2 FOR UPDATE`,[v.attemptId,v.ruleId]);
        if(!claimMatches(a,x)||a.state!=='sending'||v.customerId!==a.customer_id||v.productId!==a.product_id||v.groupId!==x.r.group_id||v.campaignId!==x.r.campaign_id||v.expectedBid!==a.before_bid||v.newBid!==a.proposed_bid)return null;
        return {ruleId:x.r.id,connectionId:x.c.id,customerId:x.c.customer_id,adAccountId:x.c.ad_account_id,connectionGeneration:x.c.connection_generation,delegationGeneration:x.c.delegation_generation};
      });
    },
    async verifyAuthority({claim}={}) {
      claim={...claim};
      if(!uuid(claim?.ruleId))return false;
      return tx(async db=>inputClaimMatches(claim,await eligible(db,await locked(db,claim.ruleId),claim.slotMs)));
    },
    async verifyBudget({claim}={}) {
      claim={...claim};
      if(!uuid(claim?.ruleId))return false;
      return tx(async db=>inputClaimMatches(claim,await eligible(db,await locked(db,claim.ruleId),claim.slotMs)));
    },
    async finish(v={}) {
      v={...v};
      if(!uuid(v.ruleId)||!uuid(v.attemptId)||!uuid(v.slotId)||!pairs[v.status]?.includes(v.reason))return null;
      return tx(async db=>{
        const x=await locked(db,v.ruleId,null,'write',true);if(!x)return null;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 AND rule_id=$2 AND slot_id=$3 AND rule_version=$4 FOR UPDATE`,[v.attemptId,v.ruleId,v.slotId,v.ruleVersion]);
        if(!a||!(v.status==='applied'?a.state==='consumed':v.status==='unconfirmed'?['sending','consumed'].includes(a.state):a.state==='claimed'))return null;
        let status=v.status,reason=v.reason;const n=await clock(db);
        if(status==='applied'&&(!x.ownerActive||!identity(x.r,x.c,n)||x.authority===null||String(x.r.admin_registry_version)!==x.authority||Number(x.r.rule_version)!==Number(a.rule_version)||Number(x.r.control_version)!==Number(a.control_version)||!await targetCurrent(db,x.r,x.c,n)||!await approvalCurrent(db,x.r,n))) {status='unconfirmed';reason='target_or_rule_changed_after_send';}
        await db.query(`UPDATE ${S}.attempts SET state=$2,reason=$3,finished_at=clock_timestamp(),attempt_version=attempt_version+1 WHERE id=$1`,[a.id,status,reason]);
        if(status==='applied')await db.query(`UPDATE ${S}.rules SET confirmed_bid=$2 WHERE id=$1`,[v.ruleId,a.proposed_bid]);
        if(['paused','unconfirmed'].includes(status))await db.query(`UPDATE ${S}.rules SET running=false,control_version=control_version+CASE WHEN running THEN 1 ELSE 0 END,stop_reason=$2 WHERE id=$1`,[v.ruleId,reason]);
        const {rows:[r]}=await db.query(`SELECT running FROM ${S}.rules WHERE id=$1`,[v.ruleId]);
        return {recorded:true,status,reason,controlState:r.running?'running':'stopped'};
      });
    },
    async observe(event) {
      if(!event||!['host_attention','host_ticks_missed','host_tick','tick_missed','tick_started','tick_finished'].includes(event.event))throw new TypeError('invalid_observation');
      const payload=JSON.stringify(event);
      if(Buffer.byteLength(payload,'utf8')>131072)throw new TypeError('invalid_observation');
      await tx(db=>db.query(`INSERT INTO ${S}.observations(event) VALUES($1::jsonb)`,[payload]));return {ok:true};
    },
    async stop({ruleId,actorId,operationId}={}) {
      const actor={...await resolveActor()};if(!uuid(ruleId)||!uuid(operationId)||actor.id!==actorId)return null;
      return tx(async db=>{
        const x=await locked(db,ruleId,actor,'stop');if(!x)return null;
        const {rows:[old]}=await db.query(`SELECT * FROM ${S}.control_operations WHERE operation_id=$1`,[operationId]);
        if(old)return old.rule_id===ruleId&&old.actor_id===actor.id&&old.session_id===actor.sessionId&&old.kind==='stop'&&!x.r.running&&Number(x.r.control_version)===old.result.controlVersion?old.result:null;
        const {rows:[stopped]}=await db.query(`UPDATE ${S}.rules SET running=false,control_version=control_version+1,stop_reason=CASE WHEN stop_day=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date THEN 'daily_budget_reached' ELSE 'admin_stopped' END WHERE id=$1 RETURNING control_version`,[ruleId]);
        const {rows:[flight]}=await db.query(`SELECT EXISTS(SELECT FROM ${S}.attempts WHERE rule_id=$1 AND state IN('sending','consumed','unconfirmed')) AS value`,[ruleId]);
        const result={stopped:true,inFlight:flight.value,controlVersion:Number(stopped.control_version)};
        await db.query(`INSERT INTO ${S}.control_operations(operation_id,rule_id,actor_id,session_id,kind,payload,result) VALUES($1,$2,$3,$4,'stop','{}'::jsonb,$5::jsonb)`,[operationId,ruleId,actor.id,actor.sessionId,JSON.stringify(result)]);
        if(!await authorizePersistentConnection(db,{actor,connectionId:x.c.id,capability:'stop',trustedAdminActorId}))throw Error('session_expired');return result;
      });
    },
    async recordSpend(v={}) {
      v={...v};
      if(!uuid(v.ruleId)||!uuid(v.connectionGeneration)||!uuid(v.delegationGeneration)||!integer(v.spendWon,0,Number.MAX_SAFE_INTEGER)||!integer(v.observedAtMs,0,Number.MAX_SAFE_INTEGER)||!integer(v.dataThroughMs,0,v.observedAtMs)||typeof v.date!=='string'||v.currency!=='KRW'||v.coverage!=='day_start_to_data_through')return false;
      return tx(async db=>{
        const x=await locked(db,v.ruleId);if(!x)return false;const n=await clock(db),{r,c}=x;
        if(x.authority===null||!identity(r,c,n)||v.customerId!==r.customer_id||v.productId!==r.product_id||v.connectionGeneration!==r.connection_generation||v.delegationGeneration!==r.delegation_generation||v.observedAtMs>n.ms||new Date(v.dataThroughMs+32400000).toISOString().slice(0,10)!==v.date)return false;
        const {rows:[old]}=await db.query(`SELECT *,day_kst::text AS date FROM ${S}.spend WHERE rule_id=$1`,[r.id]);
        if(old&&(v.date<old.date||v.dataThroughMs<Number(old.data_through_ms)||v.observedAtMs<Number(old.observed_at_ms)||(v.dataThroughMs===Number(old.data_through_ms)&&v.spendWon!==Number(old.spend_won))))return false;
        await db.query(`INSERT INTO ${S}.spend(rule_id,customer_id,product_id,connection_generation,delegation_generation,day_kst,spend_won,observed_at_ms,data_through_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(rule_id) DO UPDATE SET customer_id=excluded.customer_id,product_id=excluded.product_id,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,day_kst=excluded.day_kst,spend_won=excluded.spend_won,observed_at_ms=excluded.observed_at_ms,data_through_ms=excluded.data_through_ms`,[r.id,r.customer_id,r.product_id,r.connection_generation,r.delegation_generation,v.date,v.spendWon,v.observedAtMs,v.dataThroughMs]);
        await budget(db,r,n,c);return true;
      });
    },
    async saveRule({actor,ruleId,connectionId,expectedRuleVersion,productId,campaignId,groupId,minBid,maxBid,maxChange,dailyBudgetWon,windows,confirmedBid,singleWriterAgreement}={}) {
      if(!uuid(ruleId)||!uuid(connectionId)||!integer(expectedRuleVersion,-1,Number.MAX_SAFE_INTEGER-1)||!validId(productId,'nad')||!validId(campaignId,'cmp')||!validId(groupId,'grp')||!bid(minBid)||!bid(maxBid)||minBid>maxBid||!integer(maxChange,10,100000)||maxChange%10||!integer(dailyBudgetWon,0,1000000000)||!validTimeWindows(windows,minBid,maxBid)||!bid(confirmedBid)||typeof singleWriterAgreement!=='boolean')return null;
      actor={...actor};windows=structuredClone(windows);
      return tx(async db=>{
        const c=await authorizePersistentConnection(db,{actor,connectionId,capability:'configure',trustedAdminActorId});if(!c)return null;
        const n=await clock(db),synthetic={connection_id:connectionId,product_id:productId,campaign_id:campaignId,group_id:groupId};
        if(!await targetCurrent(db,synthetic,c,n))return null;
        const {rows:[old]}=await db.query(`SELECT * FROM ${S}.rules WHERE id=$1 FOR UPDATE`,[ruleId]);
        if(old&&(old.connection_id!==connectionId||old.product_id!==productId||Number(old.rule_version)!==expectedRuleVersion))return null;
        if(!old&&expectedRuleVersion!==-1)return null;
        const version=expectedRuleVersion+1,authority=await serviceAuthority(db);if(authority===null)return null;
        await db.query(`INSERT INTO ${S}.rules(id,connection_id,customer_id,connection_generation,delegation_generation,campaign_id,group_id,product_id,rule_version,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,single_writer_agreement,admin_registry_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17) ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,campaign_id=excluded.campaign_id,group_id=excluded.group_id,rule_version=excluded.rule_version,min_bid=excluded.min_bid,max_bid=excluded.max_bid,max_change=excluded.max_change,daily_budget_won=excluded.daily_budget_won,windows=excluded.windows,confirmed_bid=excluded.confirmed_bid,single_writer_agreement=excluded.single_writer_agreement,admin_registry_version=excluded.admin_registry_version,running=false,control_version=${S}.rules.control_version+1,updated_at=clock_timestamp()`,[ruleId,connectionId,c.customer_id,c.connection_generation,c.delegation_generation,campaignId,groupId,productId,version,minBid,maxBid,maxChange,dailyBudgetWon,JSON.stringify(windows),confirmedBid,singleWriterAgreement,authority]);
        await db.query(`UPDATE ${S}.rule_approvals SET active=false WHERE rule_id=$1`,[ruleId]);
        if(!await authorizePersistentConnection(db,{actor,connectionId,capability:'configure',trustedAdminActorId})||!await targetCurrent(db,synthetic,c,await clock(db)))throw Error('authority_expired');
        return {ruleId,ruleVersion:version,running:false};
      });
    },
    async startRule({actor,ruleId,operationId,expectedRuleVersion,expectedControlVersion,reviewedSpend}={}) {
      if(!uuid(ruleId)||!uuid(operationId)||!integer(expectedRuleVersion,0,Number.MAX_SAFE_INTEGER)||!integer(expectedControlVersion,0,Number.MAX_SAFE_INTEGER)||!reviewedSpend)return null;
      actor={...actor};reviewedSpend=reportedBudgetEnabled?{date:reviewedSpend.date,spendWon:reviewedSpend.spendWon,observedAtMs:reviewedSpend.observedAtMs,basis:reviewedSpend.basis}:{date:reviewedSpend.date,spendWon:reviewedSpend.spendWon,dataThroughMs:reviewedSpend.dataThroughMs};
      const payload={expectedRuleVersion,expectedControlVersion,reviewedSpend};
      return tx(async db=>{
        const x=await locked(db,ruleId,actor,'write');if(!x)return null;const {r,c}=x,n=await clock(db);
        const {rows:[old]}=await db.query(`SELECT * FROM ${S}.control_operations WHERE operation_id=$1`,[operationId]);
        if(old)return old.rule_id===ruleId&&old.actor_id===actor.id&&old.session_id===actor.sessionId&&old.kind==='start'&&isDeepStrictEqual(old.payload,payload)&&r.running&&Number(r.control_version)===old.result.controlVersion&&x.authority!==null&&String(r.admin_registry_version)===x.authority&&identity(r,c,n)&&await targetCurrent(db,r,c,n)&&await approvalCurrent(db,r,n)?old.result:null;
        if(r.running||Number(r.rule_version)!==expectedRuleVersion||Number(r.control_version)!==expectedControlVersion||!r.single_writer_agreement||x.authority===null||String(r.admin_registry_version)!==x.authority||!identity(r,c,n)||!await targetCurrent(db,r,c,n)||!await approvalCurrent(db,r,n)||r.stop_date===n.day)return null;
        const {e,valid}=await spendEvidence(db,r,n,c);
        if(!valid||reviewedSpend.date!==e.date||reviewedSpend.spendWon!==Number(e.spend_won)||Number(e.spend_won)>=Number(r.daily_budget_won)
          ||(reportedBudgetEnabled?reviewedSpend.basis!=='reported_cumulative'||reviewedSpend.observedAtMs!==Number(e.observed_at_ms):reviewedSpend.dataThroughMs!==Number(e.data_through_ms)))return null;
        const {rows:[busy]}=await db.query(`SELECT EXISTS(SELECT FROM ${S}.attempts WHERE customer_id=$1 AND product_id=$2 AND state IN ${unresolved}) AS value`,[r.customer_id,r.product_id]);if(busy.value)return null;
        await db.query(`UPDATE ${S}.rules SET running=true,control_version=control_version+1,stop_reason=NULL,updated_at=clock_timestamp() WHERE id=$1`,[ruleId]);
        const b=await budget(db,{...r,running:true},n,c);if(!b.allowed){await db.query(`UPDATE ${S}.rules SET running=false WHERE id=$1`,[ruleId]);return null;}
        const result={started:true,ruleId,controlVersion:expectedControlVersion+1};
        await db.query(`INSERT INTO ${S}.control_operations(operation_id,rule_id,actor_id,session_id,kind,payload,result) VALUES($1,$2,$3,$4,'start',$5::jsonb,$6::jsonb)`,[operationId,ruleId,actor.id,actor.sessionId,JSON.stringify(payload),JSON.stringify(result)]);
        if(!await authorizePersistentConnection(db,{actor,connectionId:c.id,capability:'write',trustedAdminActorId})||!await targetCurrent(db,r,c,await clock(db))||!await approvalCurrent(db,r,await clock(db)))throw Error('authority_expired');return result;
      });
    },
    // Server-only review tools: do not mount recordRuleApproval on a generic
    // HTTP body or infer advertiser agreement from provider API access. The
    // reviewer supplies the exact agreed settings and durable evidence ref.
    async readRuleForApproval({actor,ruleId}={}) {
      if(!uuid(ruleId))return null;actor={...actor};
      return tx(async db=>{const x=await locked(db,ruleId,actor,'configure');if(!x)return null;return {ruleId,ruleVersion:Number(x.r.rule_version),settings:ruleSettings(x.r)};});
    },
    async recordRuleApproval({actor,ruleId,expectedRuleVersion,reviewedSettings,evidenceRef,termsVersion,expiresAt}={}) {
      if(!uuid(ruleId)||!integer(expectedRuleVersion,0,Number.MAX_SAFE_INTEGER)||!reviewedSettings||typeof evidenceRef!=='string'||!evidenceRef.trim()||evidenceRef.length>500||typeof termsVersion!=='string'||!termsVersion.trim()||termsVersion.length>100||!Number.isFinite(Date.parse(expiresAt)))return null;
      actor={...actor};reviewedSettings=structuredClone(reviewedSettings);
      return tx(async db=>{
        const x=await locked(db,ruleId,actor,'configure');if(!x)return null;const n=await clock(db),{r,c}=x;
        if(Number(r.rule_version)!==expectedRuleVersion||!isDeepStrictEqual(ruleSettings(r),reviewedSettings)||Date.parse(expiresAt)<=n.ms||Date.parse(expiresAt)>Date.parse(c.delegation_expires_at))return null;
        const hash=fingerprint(reviewedSettings);
        await db.query(`UPDATE ${S}.rule_approvals SET active=false WHERE rule_id=$1`,[ruleId]);
        await db.query(`INSERT INTO ${S}.rule_approvals(rule_id,rule_version,connection_generation,delegation_generation,settings_fingerprint,evidence_ref,terms_version,approved_by,session_id,active,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10::timestamptz)`,[ruleId,expectedRuleVersion,r.connection_generation,r.delegation_generation,hash,evidenceRef,termsVersion,actor.id,actor.sessionId,expiresAt]);
        if(!await authorizePersistentConnection(db,{actor,connectionId:c.id,capability:'configure',trustedAdminActorId})||!await approvalCurrent(db,r,await clock(db)))throw Error('authority_expired');
        return {approved:true,ruleId,ruleVersion:expectedRuleVersion,settingsFingerprint:hash};
      });
    },
    async loadReconciliationContext({actor,attemptId}={}) {
      if(!uuid(attemptId))return null;actor={...actor};
      return tx(async db=>{
        const {rows:[ref]}=await db.query(`SELECT rule_id FROM ${S}.attempts WHERE id=$1`,[attemptId]);if(!ref)return null;
        const x=await locked(db,ref.rule_id,actor,'stop',true);if(!x||x.authority===null)return null;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 FOR UPDATE`,[attemptId]);
        const context=reconciliationContext(x,a);if(!context)return null;
        if(!await authorizePersistentConnection(db,{actor,connectionId:x.c.id,capability:'stop',trustedAdminActorId}))return null;
        return context;
      });
    },
    // Server-only attested record. A trusted reconciliation service must obtain
    // both a provider observation and independent request-settlement evidence;
    // never mount this method as an HTTP body->DB operation.
    async commitReconciliation({actor,operationId,context,observation,settlement}={}) {
      if(!uuid(operationId)||!uuid(context?.attemptId)||!uuid(context?.ruleId)||!observation||!settlement)return null;
      actor={...actor};context=structuredClone(context);observation=structuredClone(observation);settlement=structuredClone(settlement);
      return tx(async db=>{
        const x=await locked(db,context.ruleId,actor,'stop',true);if(!x||x.authority===null)return null;
        const {rows:[a]}=await db.query(`SELECT * FROM ${S}.attempts WHERE id=$1 AND rule_id=$2 FOR UPDATE`,[context.attemptId,context.ruleId]);
        const expected=reconciliationContext(x,a);if(!expected||!isDeepStrictEqual(expected,context))return null;
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2))',[operationId]);
        if((await db.query(`SELECT operation_id FROM ${S}.reconciliations WHERE operation_id=$1 OR attempt_id=$2`,[operationId,a.id])).rows.length)return null;
        const n=await clock(db),binding=historicalBinding(context);
        const goodText=value=>typeof value==='string'&&value.trim().length>0&&value.length<=500&&!/[\u0000-\u001f\u007f]/.test(value);
        if(observation.status!=='observed'||observation.source!=='naver_searchad'||observation.productType!=='SHOPPING_PRODUCT_AD'||observation.useGroupBid!==false||!isDeepStrictEqual(observation.binding,binding)||!bid(observation.bid)||!integer(observation.observedAtMs,0,n.ms)||n.ms-observation.observedAtMs>30000||!goodText(observation.evidenceRef)||!goodText(observation.authorityRef)||!['current_delegation','independent_reconciliation'].includes(observation.accessBasis))return null;
        if(settlement.settled!==true||settlement.contextFingerprint!==fingerprint(context)||!goodText(settlement.evidenceRef)||!integer(settlement.checkedAtMs,0,n.ms)||n.ms-settlement.checkedAtMs>30000)return null;
        const currentRead=x.ownerActive&&x.c.active&&x.c.read_allowed&&Date.parse(x.c.delegation_expires_at)>n.ms&&x.c.customer_id===a.customer_id&&x.c.connection_generation===a.connection_generation&&x.c.delegation_generation===a.delegation_generation;
        if(observation.accessBasis==='current_delegation'&&!currentRead)return null;
        const baselineUpdated=Boolean(currentRead&&x.r.connection_generation===a.connection_generation&&x.r.delegation_generation===a.delegation_generation&&x.r.campaign_id===a.campaign_id&&x.r.group_id===a.group_id&&x.r.product_id===a.product_id);
        await db.query(`UPDATE ${S}.attempts SET state='reconciled',reason='manual_observation_only',attempt_version=attempt_version+1 WHERE id=$1`,[a.id]);
        const {rows:[r]}=await db.query(`UPDATE ${S}.rules SET running=false,control_version=control_version+1,stop_reason='manual_reconciliation_review_required',confirmed_bid=CASE WHEN $2 THEN $3 ELSE confirmed_bid END,updated_at=clock_timestamp() WHERE id=$1 RETURNING control_version`,[x.r.id,baselineUpdated,observation.bid]);
        await db.query(`UPDATE ${S}.rule_approvals SET active=false WHERE rule_id=$1`,[x.r.id]);
        await db.query(`INSERT INTO ${S}.reconciliations(operation_id,attempt_id,rule_id,actor_id,session_id,prior_state,prior_reason,context_fingerprint,binding,observed_bid,observed_at_ms,source_evidence_ref,access_basis,authority_ref,settlement_evidence_ref,baseline_updated,control_version_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17)`,[operationId,a.id,x.r.id,actor.id,actor.sessionId,a.state,a.reason,fingerprint(context),JSON.stringify(binding),observation.bid,observation.observedAtMs,observation.evidenceRef,observation.accessBasis,observation.authorityRef,settlement.evidenceRef,baselineUpdated,r.control_version]);
        if(!await authorizePersistentConnection(db,{actor,connectionId:x.c.id,capability:'stop',trustedAdminActorId}))throw Error('session_expired');
        return {recorded:true,attemptId:a.id,reconciliationId:operationId,originalOutcome:'unknown',observedBid:observation.bid,baselineUpdated,ruleStoppedAtCommit:true,controlVersion:Number(r.control_version)};
      });
    },
  });
}
