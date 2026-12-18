import {randomUUID} from 'node:crypto';
// UNMOUNTED REVIEW CANDIDATE. Only trusted server-side implementations may be
// supplied as dependencies. Evidence must be verified independently of the
// applicant and bound to the exact request, company and source revision. Both
// identity and operator authorization are rechecked before commit. The source
// row and request are locked in the same database transaction. Actual evidence
// verification and operator authority must be provided by the deployment.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ident=x=>typeof x==='string'&&UUID.test(x);
const ref=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(x);
const revision=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,17})$/.test(x);
const bad=code=>({ok:false,code});
export function createAdvertiserApprovalService({pool,verifySession,verifyOperator,verifyEvidence,now=Date.now}={}) {
 if (!pool?.connect||![verifySession,verifyOperator,verifyEvidence,now].every(x=>typeof x==='function')) throw TypeError('invalid_dependencies');
 async function tx(fn){const db=await pool.connect();try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}catch(e){try{await db.query('ROLLBACK');}catch{}throw e;}finally{db.release();}}
 async function identity(token){try{if(typeof token!=='string'||!token||token.length>8192)return null;const u=await verifySession(token);return ident(u?.id)?u:null;}catch{return null;}}
 async function operator(userId){try{return await verifyOperator(userId)===true;}catch{return false;}}
 async function audit(db,companyId,actorId,action){await db.query('INSERT INTO advertiser_admin_review.audit_events(id,company_id,actor_user_id,action,outcome) VALUES($1,$2,$3,$4,$5)',[randomUUID(),companyId,actorId,action,'success']);}
 return Object.freeze({
  async approve(token,requestId,connectionId,evidenceRef){
   const actor=await identity(token);if(!actor)return bad('unauthenticated');
   if(!ident(requestId)||!ident(connectionId)||!ref(evidenceRef))return bad('invalid_input');
   if(!await operator(actor.id))return bad('forbidden');
   try{return await tx(async db=>{
    const request=await db.query("SELECT r.id,r.company_id,r.requested_by,r.customer_id,r.status FROM advertiser_admin_review.ad_connection_requests r JOIN advertiser_admin_review.companies c ON c.id=r.company_id AND c.status='active' JOIN advertiser_admin_review.memberships m ON m.company_id=r.company_id AND m.user_id=r.requested_by AND m.status='active' AND m.role='owner' WHERE r.id=$1 FOR UPDATE OF r,c,m",[requestId]);
    const r=request.rows[0];if(!r||r.status!=='pending')return bad('not_found');
    const source=await db.query("SELECT id,customer_id,ad_account_id,revision::text,connection_generation,delegation_generation,active,read_allowed,delegation_expires_at FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE",[connectionId]);
    const s=source.rows[0], expires=s?.delegation_expires_at;
    if(!s||s.id!==connectionId||s.customer_id!==r.customer_id||s.active!==true||s.read_allowed!==true||!revision(s.revision)||!ident(s.connection_generation)||!ident(s.delegation_generation)||typeof s.ad_account_id!=='string'||!s.ad_account_id|| (expires!==null&&(!Number.isFinite(new Date(expires).getTime())||new Date(expires).getTime()<=now())))return bad('source_unverified');
    // serialize cross-company attempts for the same source, even before insert.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[connectionId]);
    const existing=await db.query("SELECT id FROM advertiser_admin_review.ad_connections WHERE source_system='autobid' AND external_connection_id=$1 AND approval_status='approved' AND revoked_at IS NULL",[connectionId]);
    if(existing.rowCount)return bad('already_connected');
    const evidence=await verifyEvidence({evidenceRef,operatorId:actor.id,requestId,companyId:r.company_id,customerId:r.customer_id,connectionId,accountId:s.ad_account_id,revision:s.revision,connectionGeneration:s.connection_generation,delegationGeneration:s.delegation_generation});
    const keys={evidenceRef,operatorId:actor.id,requestId,companyId:r.company_id,customerId:r.customer_id,connectionId,accountId:s.ad_account_id,revision:s.revision,connectionGeneration:s.connection_generation,delegationGeneration:s.delegation_generation};
    if(!evidence||evidence.verified!==true||Object.entries(keys).some(([k,v])=>evidence[k]!==v)||typeof evidence.expiresAt!=='string'||!Number.isFinite(Date.parse(evidence.expiresAt))||Date.parse(evidence.expiresAt)<=now())return bad('evidence_unverified');
    const current=await identity(token);if(current?.id!==actor.id||!await operator(actor.id))return bad('forbidden');
    if(Date.parse(evidence.expiresAt)<=now() || (expires!==null && new Date(expires).getTime()<=now())) return bad('evidence_unverified');
    // Recheck against the database clock immediately before writing.
    const fresh=await db.query('SELECT clock_timestamp() < $1::timestamptz AND ($2::timestamptz IS NULL OR clock_timestamp() < $2::timestamptz) AS valid',[evidence.expiresAt,expires]);
    if(fresh.rows[0]?.valid!==true) return bad('evidence_unverified');
    const mappingId=randomUUID();
    await db.query("INSERT INTO advertiser_admin_review.ad_connections(id,company_id,source_system,external_connection_id,approval_status,verified_at,approved_by) VALUES($1,$2,'autobid',$3,'approved',clock_timestamp(),$4)",[mappingId,r.company_id,connectionId,actor.id]);
    await db.query('INSERT INTO advertiser_admin_review.ad_connection_approval_proofs(request_id,mapping_id,operator_id,evidence_ref,source_revision,source_connection_generation,source_delegation_generation,evidence_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[requestId,mappingId,actor.id,evidenceRef,s.revision,s.connection_generation,s.delegation_generation,evidence.expiresAt]);
    const changed=await db.query("UPDATE advertiser_admin_review.ad_connection_requests SET status='approved' WHERE id=$1 AND status='pending'",[requestId]);
    if(changed.rowCount!==1)throw Error('concurrent_change');
    await audit(db,r.company_id,actor.id,'advertising_connection.approved');
    return {ok:true,status:'approved',mappingId};
   });}catch(e){return bad(e?.code==='23505'?'already_connected':'unavailable');}
  },
  async revoke(token,requestId){
   const actor=await identity(token);if(!actor)return bad('unauthenticated');
   if(!ident(requestId))return bad('invalid_input');
   if(!await operator(actor.id))return bad('forbidden');
   try{return await tx(async db=>{
    const found=await db.query("SELECT r.company_id,p.mapping_id FROM advertiser_admin_review.ad_connection_requests r JOIN advertiser_admin_review.ad_connection_approval_proofs p ON p.request_id=r.id JOIN advertiser_admin_review.ad_connections c ON c.id=p.mapping_id WHERE r.id=$1 AND r.status='approved' AND c.approval_status='approved' AND c.revoked_at IS NULL FOR UPDATE OF r,c",[requestId]);
    const row=found.rows[0];if(!row)return bad('not_found');
    const current=await identity(token);if(current?.id!==actor.id||!await operator(actor.id))return bad('forbidden');
    await db.query("UPDATE advertiser_admin_review.ad_connections SET approval_status='revoked',revoked_at=clock_timestamp() WHERE id=$1",[row.mapping_id]);
    await db.query("UPDATE advertiser_admin_review.ad_connection_requests SET status='revoked' WHERE id=$1",[requestId]);
    await audit(db,row.company_id,actor.id,'advertising_connection.revoked');
    return {ok:true,status:'revoked'};
   });}catch{return bad('unavailable');}
  }
 });
}
