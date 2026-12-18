// Server-side adapters for the existing Kitsnode Auth and separately managed
// advertiser-admin membership/account mapping. They can share a Supabase project
// and database, but must enforce company and source authorization independently.
// pg-compatible `query(text, params)` clients are injected; use least-privilege
// server credentials and never publish either client or key. Unmounted review code:
// the canonical autobid binding fingerprint resolver and schema must be verified
// in an isolated test before any production use; never rely on Auth login alone.
export function createSupabaseAdsAdapters({authClient,adminDb,sourceDb,resolveFingerprint,now=Date.now}={}) {
 if (typeof authClient?.auth?.getUser!=='function' || typeof adminDb?.query!=='function' || typeof sourceDb?.query!=='function' || typeof resolveFingerprint!=='function' || typeof now!=='function') throw TypeError('invalid_dependencies');
 return {
  async verifySession(token) {
   const {data,error} = await authClient.auth.getUser(token);
   const user=data?.user, t=now();
   if(error || !user?.id || user.is_anonymous!==false || !user.email_confirmed_at || !Number.isFinite(Date.parse(user.email_confirmed_at)) || !Number.isFinite(t))return null;
   if(user.banned_until!=null && (!Number.isFinite(Date.parse(user.banned_until)) || Date.parse(user.banned_until)>t))return null;
   return {id:user.id};
  },
  async getCompanyAuthorization({actorId,companyId}) {
   const r=await adminDb.query(`select c.id company_id,c.status company_status,m.user_id,m.status member_status,m.role,m.can_read_ads from advertiser_admin_review.companies c join advertiser_admin_review.memberships m on m.company_id=c.id where c.id=$1 and m.user_id=$2 limit 2`,[companyId,actorId]);
   if(!Array.isArray(r.rows) || r.rows.length!==1)return null;
   const m=r.rows[0];return {actorId:m.user_id,companyId:m.company_id,companyStatus:m.company_status,membershipStatus:m.member_status,canReadAds:m.role==='owner'||m.can_read_ads===true};
  },
  async listConnections({companyId,limit}) {
   const r=await adminDb.query(`select ac.company_id,ac.external_connection_id from advertiser_admin_review.ad_connections ac join advertiser_admin_review.ad_connection_approval_proofs p on p.mapping_id=ac.id and p.evidence_expires_at > clock_timestamp() where ac.company_id=$1 and ac.source_system='autobid' and ac.approval_status='approved' and ac.verified_at is not null and ac.approved_by is not null and ac.revoked_at is null order by ac.id limit $2`,[companyId,limit]);
   return r.rows.map(m=>({companyId:m.company_id,connectionId:m.external_connection_id}));
  },
  async getAuthorization({actorId,companyId,connectionId}) {
   // All inputs are SQL parameters. The source id only identifies a candidate;
   // a verified company mapping, unexpired evidence, active membership and source grant are required.
   const m=await adminDb.query(`select c.id company_id,c.status company_status,m.user_id,m.status member_status,m.role,m.can_read_ads,ac.external_connection_id,ac.approval_status,ac.verified_at,ac.approved_by,ac.revoked_at,p.request_id proof_id,p.source_revision::text proof_revision,p.source_connection_generation proof_connection_generation,p.source_delegation_generation proof_delegation_generation,p.evidence_expires_at proof_expires_at from advertiser_admin_review.companies c join advertiser_admin_review.memberships m on m.company_id=c.id join advertiser_admin_review.ad_connections ac on ac.company_id=c.id join advertiser_admin_review.ad_connection_approval_proofs p on p.mapping_id=ac.id and p.evidence_expires_at > clock_timestamp() where c.id=$1 and m.user_id=$2 and ac.external_connection_id=$3 and ac.source_system='autobid' limit 2`,[companyId,actorId,connectionId]);
   if (!Array.isArray(m.rows) || m.rows.length!==1) return null;
   const a=m.rows[0];
   if (!a.verified_at || !a.approved_by || a.revoked_at !== null || !a.proof_id || !a.proof_expires_at || !Number.isFinite(new Date(a.proof_expires_at).getTime()) || new Date(a.proof_expires_at).getTime()<=now()) return null;
   const s=await sourceDb.query(`select id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,delegation_expires_at from kitsnode_autobid_admin.connections where id=$1 limit 2`,[connectionId]);
   if (!Array.isArray(s.rows) || s.rows.length!==1) return null;
   const source=s.rows[0],revision=Number(source.revision);
   if (!/^(0|[1-9][0-9]*)$/.test(String(source.revision)) || !Number.isSafeInteger(revision) || revision<0 || String(source.revision)!==String(a.proof_revision) || !source.connection_generation || !source.delegation_generation || source.connection_generation!==a.proof_connection_generation || source.delegation_generation!==a.proof_delegation_generation) return null;
   const bindingFingerprint=await resolveFingerprint(Object.freeze({...source}));
   return {actorId:a.user_id,companyId:a.company_id,connectionId:source.id,companyStatus:a.company_status,membershipStatus:a.member_status,canReadAds:a.role==='owner'||a.can_read_ads===true,approvalStatus:a.approval_status,approvalProofId:a.proof_id,approvalProofExpiresAt:new Date(a.proof_expires_at).toISOString(),sourceActive:source.active===true,sourceReadAllowed:source.read_allowed===true,expiresAt:source.delegation_expires_at===null?null:new Date(source.delegation_expires_at).toISOString(),bindingFingerprint,revision};
  },
  async readRows({connectionId,bindingFingerprint,since,until,limit}) {
   const r=await sourceDb.query(`select connection_id,binding_fingerprint,product_id,metric_date::text,observed_at_ms,payload from kitsnode_autobid_admin.performance_days where connection_id=$1 and binding_fingerprint=$2 and metric_date between $3::date and $4::date and expires_at > clock_timestamp() order by metric_date,product_id limit $5`,[connectionId,bindingFingerprint,since,until,limit]);
   // Postgres int8 can arrive as a string: normalize only exact safe integers.
   return r.rows.map(row=>({...row,observed_at_ms:typeof row.observed_at_ms==='string' && /^\d+$/.test(row.observed_at_ms)?Number(row.observed_at_ms):row.observed_at_ms}));
  }
 };
}
