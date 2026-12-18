import { randomUUID, randomBytes, createHash } from 'node:crypto';

// Kitsnode and advertiser admin share the existing Supabase Auth identity.
// The trusted client must target the same Auth issuer as the membership DB.
// Authentication alone grants no company access: every company request checks
// an active membership, role, and (for ads) a separately approved mapping.
// Company creation and invitation acceptance are explicit admin enrollment.
// Never use client JWT metadata for authorization. Not automatically mounted.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles = new Set(['owner', 'ads', 'inventory', 'viewer']);
const fail = code => ({ ok:false, code });
const validId = id => typeof id === 'string' && UUID.test(id);
const validEmail = value => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const hash = token => createHash('sha256').update(token).digest();
const defaults = role => ({canReadAds: role === 'owner' || role === 'ads', canReadInventory: role === 'owner' || role === 'inventory', canEditInventory:false, canEditSharedCalendar:false});

export function createAdvertiserMembershipService({ authClient, pool, inviteBaseUrl, now = () => Date.now(), runTransaction = null }) {
  if (!authClient?.auth?.getUser || !pool?.connect || typeof inviteBaseUrl !== 'string' || (runTransaction !== null && typeof runTransaction !== 'function')) throw new TypeError('invalid_dependencies');
  const base = new URL(inviteBaseUrl);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1'].includes(base.hostname))) throw new TypeError('invalid_invite_url');
  base.search = ''; base.hash = '';
  async function actor(token) {
    if (typeof token !== 'string' || !token || token.length > 8192) return null;
    try {
      const { data, error } = await authClient.auth.getUser(token);
      const u = data?.user;
      if (error || !validId(u?.id) || !validEmail(u.email) || !u.email_confirmed_at || u.is_anonymous === true || u.aud !== 'authenticated') return null;
      if (u.banned_until && (!Number.isFinite(Date.parse(u.banned_until)) || Date.parse(u.banned_until)>now())) return null;
      return {id:u.id, email:u.email.trim().toLowerCase()};
    } catch { return null; }
  }
  async function tx(subject, fn) {
    // Only the trusted server may construct runTransaction. Production uses
    // a verified Auth subject and transaction-local, non-bypass RLS role.
    if (runTransaction) return runTransaction({pool,subject,work:fn});
    const db = await pool.connect();
    try { await db.query('BEGIN'); const value = await fn(db); await db.query('COMMIT'); return value; }
    catch (e) { try { await db.query('ROLLBACK'); } catch {} throw e; }
    finally { db.release(); }
  }
  async function audit(db, companyId, userId, action) {
    await db.query('INSERT INTO advertiser_admin_review.audit_events(id,company_id,actor_user_id,action,outcome) VALUES($1,$2,$3,$4,$5)',[randomUUID(),companyId,userId,action,'success']);
  }
  async function owner(db, companyId, userId) {
    // The active company row lock serializes membership edits and prevents two
    // concurrent owners from both removing the last owner.
    const company = await db.query("SELECT id FROM advertiser_admin_review.companies WHERE id=$1 AND status='active' FOR UPDATE", [companyId]);
    if (!company.rowCount) return false;
    const member = await db.query("SELECT 1 FROM advertiser_admin_review.memberships WHERE company_id=$1 AND user_id=$2 AND status='active' AND role='owner'", [companyId,userId]);
    return member.rowCount === 1;
  }
  return Object.freeze({
    async createCompany(token, name) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (typeof name !== 'string' || name.trim().length<1 || name.trim().length>100) return fail('invalid_input');
      try { return await tx(user.id, async db => {
        const companyId=randomUUID();
        await db.query("INSERT INTO advertiser_admin_review.companies(id,name,status) VALUES($1,$2,'active')",[companyId,name.trim()]);
        await db.query("INSERT INTO advertiser_admin_review.memberships(company_id,user_id,role,status,can_read_ads,can_read_inventory) VALUES($1,$2,'owner','active',true,true)",[companyId,user.id]);
        await audit(db,companyId,user.id,'company.created');
        return {ok:true,companyId,status:'active'};
      }); } catch { return fail('unavailable'); }
    },
    async listCompanies(token) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      try { return await tx(user.id, async db => {
        const rows=await db.query("SELECT c.id,c.name,m.role,m.can_read_ads,m.can_read_inventory,m.can_edit_inventory,m.can_edit_shared_calendar FROM advertiser_admin_review.companies c JOIN advertiser_admin_review.memberships m ON m.company_id=c.id WHERE m.user_id=$1 AND m.status='active' AND c.status='active' ORDER BY c.name,c.id",[user.id]);
        return {ok:true,companies:rows.rows};
      }); } catch { return fail('unavailable'); }
    },
    async createInvite(token, companyId, email, role) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (!validId(companyId) || !validEmail(email) || !roles.has(role)) return fail('invalid_input');
      const normalized=email.trim().toLowerCase(), raw=randomBytes(32).toString('base64url'), invitationId=randomUUID(), expires=new Date(now()+7*24*60*60*1000);
      if (!Number.isFinite(expires.getTime())) return fail('unavailable');
      try { return await tx(user.id, async db => {
        if (!await owner(db,companyId,user.id)) return fail('forbidden');
        await db.query('INSERT INTO advertiser_admin_review.invitations(id,company_id,email,proposed_role,token_hash,invited_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[invitationId,companyId,normalized,role,hash(raw),user.id,expires]);
        await audit(db,companyId,user.id,'invitation.created');
        const url=new URL(base); url.hash='invite='+encodeURIComponent(raw); // fragment avoids token in web server logs
        return {ok:true,invitationId,inviteUrl:url.toString(),expiresAt:expires.toISOString()};
      }); } catch {return fail('unavailable');}
    },
    async acceptInvite(token, inviteToken) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (typeof inviteToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(inviteToken)) return fail('invalid_invitation');
      try { return await tx(user.id, async db => {
        const found=await db.query("SELECT i.id,i.company_id,i.email,i.proposed_role FROM advertiser_admin_review.invitations i JOIN advertiser_admin_review.companies c ON c.id=i.company_id AND c.status='active' WHERE i.token_hash=$1 AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp() FOR UPDATE OF i,c",[hash(inviteToken)]);
        const invite=found.rows[0]; if (!invite || invite.email.toLowerCase()!==user.email || !roles.has(invite.proposed_role)) return fail('invalid_invitation');
        const existing=await db.query('SELECT status FROM advertiser_admin_review.memberships WHERE company_id=$1 AND user_id=$2 FOR UPDATE',[invite.company_id,user.id]);
        // Removed or suspended members require explicit owner reinstatement.
        if (existing.rowCount) return fail('membership_exists');
        const d=defaults(invite.proposed_role);
        await db.query("INSERT INTO advertiser_admin_review.memberships(company_id,user_id,role,status,can_read_ads,can_read_inventory,can_edit_inventory,can_edit_shared_calendar) VALUES($1,$2,$3,'active',$4,$5,$6,$7)",[invite.company_id,user.id,invite.proposed_role,d.canReadAds,d.canReadInventory,d.canEditInventory,d.canEditSharedCalendar]);
        await db.query('UPDATE advertiser_admin_review.invitations SET consumed_at=clock_timestamp() WHERE id=$1',[invite.id]);
        await audit(db,invite.company_id,user.id,'invitation.accepted');
        return {ok:true,companyId:invite.company_id};
      }); } catch {return fail('unavailable');}
    },
    async createAdRequest(token,companyId,customerId) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (!validId(companyId) || typeof customerId!=='string' || !/^[0-9]{1,20}$/.test(customerId)) return fail('invalid_input');
      try {return await tx(user.id, async db=>{
        if (!await owner(db,companyId,user.id)) return fail('forbidden');
        const id=randomUUID();
        await db.query("INSERT INTO advertiser_admin_review.ad_connection_requests(id,company_id,requested_by,customer_id,status) VALUES($1,$2,$3,$4,'pending')",[id,companyId,user.id,customerId]);
        await audit(db,companyId,user.id,'advertising_connection.requested');
        return {ok:true,requestId:id,status:'pending'};
      });} catch(e){return fail(e?.code==='23505'?'conflict':'unavailable');}
    },
    async listAdRequests(token,companyId) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (!validId(companyId)) return fail('invalid_input');
      try {return await tx(user.id, async db=>{
        if (!await owner(db,companyId,user.id)) return fail('forbidden');
        const result=await db.query('SELECT id,customer_id,status,created_at FROM advertiser_admin_review.ad_connection_requests WHERE company_id=$1 ORDER BY created_at DESC LIMIT 100',[companyId]);
        return {ok:true,requests:result.rows};
      });} catch{return fail('unavailable');}
    },
    async listMembers(token,companyId) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (!validId(companyId)) return fail('invalid_input');
      try {return await tx(user.id, async db=>{
        if (!await owner(db,companyId,user.id)) return fail('forbidden');
        const rows=await db.query('SELECT user_id,role,status,can_read_ads,can_read_inventory,can_edit_inventory,can_edit_shared_calendar FROM advertiser_admin_review.memberships WHERE company_id=$1 ORDER BY user_id',[companyId]);
        return {ok:true,members:rows.rows};
      });} catch{return fail('unavailable');}
    },
    async setMember(token,companyId,targetId,changes) {
      const user=await actor(token); if (!user) return fail('unauthenticated');
      if (!validId(companyId)||!validId(targetId)||!changes||!roles.has(changes.role)||!['active','suspended','removed'].includes(changes.status)||!['canReadAds','canReadInventory','canEditInventory','canEditSharedCalendar'].every(k=>typeof changes[k]==='boolean')||(changes.canEditInventory&&!changes.canReadInventory)||(changes.role==='viewer'&&(changes.canEditInventory||changes.canEditSharedCalendar))) return fail('invalid_input');
      try {return await tx(user.id, async db=>{
        if (!await owner(db,companyId,user.id)) return fail('forbidden');
        const target=await db.query('SELECT role,status FROM advertiser_admin_review.memberships WHERE company_id=$1 AND user_id=$2 FOR UPDATE',[companyId,targetId]);
        if (!target.rowCount) return fail('not_found');
        if (target.rows[0].role==='owner'&&target.rows[0].status==='active'&&(changes.role!=='owner'||changes.status!=='active')) {
          const count=await db.query("SELECT count(*)::int AS n FROM advertiser_admin_review.memberships WHERE company_id=$1 AND status='active' AND role='owner'",[companyId]);
          if (count.rows[0].n<=1) return fail('last_owner');
        }
        await db.query('UPDATE advertiser_admin_review.memberships SET role=$3,status=$4,can_read_ads=$5,can_read_inventory=$6,can_edit_inventory=$7,can_edit_shared_calendar=$8 WHERE company_id=$1 AND user_id=$2',[companyId,targetId,changes.role,changes.status,changes.canReadAds,changes.canReadInventory,changes.canEditInventory,changes.canEditSharedCalendar]);
        await audit(db,companyId,user.id,'membership.updated');
        return {ok:true};
      });} catch{return fail('unavailable');}
    }
  });
}
