import {createHash} from 'node:crypto';
import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const inactive = () => ({active:false});
function canonicalVersion(value) {
  if (Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n) return value;
  return null;
}
function snapshot(value, administratorId) {
  if (!value || Array.isArray(value) || typeof value !== 'object' || value.ready !== true
    || Object.keys(value).length !== 3 || !Object.hasOwn(value,'version') || !Object.hasOwn(value,'ids')
    || !Array.isArray(value.ids) || value.ids.length < 1 || value.ids.length > 1000
    || !value.ids.every(uuid)) return null;
  const version = canonicalVersion(value.version), ids = value.ids.map(id => id.toLowerCase()).sort();
  if (version === null || new Set(ids).size !== ids.length || !ids.includes(administratorId)) return null;
  return JSON.stringify({version,ids});
}
function generation(canonical) {
  // UUIDv8: deterministic application hash, never a bearer credential.
  const bytes = createHash('sha256').update('kitsnode-admin-registry\0').update(canonical).digest().subarray(0,16);
  bytes[6] = (bytes[6] & 15) | 128; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

/** Server-only read adapter for existing RPCs. Importing/construction performs
 * no auth/network/database calls. The service-role client stays on the server.
 * No registry setup, readiness activation or user metadata authorization occurs.
 * Snapshot checks detect observed changes, not an atomic DB transaction across
 * the HTTP operation; privileged mutations still need transactional fences.
 */
export function createAutobidAdminSupabaseAuthority({enabled=false, authClient, serviceClient, trustedAdminActorId, now=Date.now}={}) {
  if (enabled !== true) return Object.freeze({verifySession:async()=>null, administratorState:async()=>inactive()});
  if (!uuid(trustedAdminActorId) || typeof authClient?.auth?.getUser !== 'function'
    || typeof serviceClient?.rpc !== 'function' || typeof now !== 'function') throw TypeError('invalid_dependencies');
  const administratorId = trustedAdminActorId.toLowerCase();
  const rpc = async (name,args) => {
    const response = await serviceClient.rpc(name,args);
    if (!response || response.error) throw Error('authority_unavailable');
    return response.data;
  };
  const active = async (actorId,sessionId) => {
    if (!uuid(actorId) || actorId.toLowerCase() !== administratorId || !uuid(sessionId)) return false;
    return await rpc('kits_invite_active_session',{p_user:administratorId,p_session:sessionId.toLowerCase()}) === true;
  };
  const verify = createActiveSessionVerifier({authClient, now, isActive:({userId,sessionId})=>active(userId,sessionId)});
  return Object.freeze({
    async verifySession(token) {
      const actor = await verify(token);
      if (!actor || actor.id.toLowerCase() !== administratorId) return null;
      // Auth verification and the live-session RPC can span token expiry.
      // Recheck the same verified token after every awaited verification step
      // and pass its expiry to the service's final authority check.
      try {
        const claims = JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
        const checkedAtMs = now(), expiresAtMs = claims.exp * 1000;
        if (!Number.isSafeInteger(checkedAtMs) || checkedAtMs < 0 || !Number.isSafeInteger(claims.exp)
          || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= checkedAtMs) return null;
        return {id:administratorId,sessionId:actor.sessionId.toLowerCase(),expiresAtMs};
      } catch { return null; }
    },
    async administratorState({actorId,sessionId}={}) {
      if (!uuid(actorId) || actorId.toLowerCase() !== administratorId || !uuid(sessionId)) return inactive();
      try {
        const before = snapshot(await rpc('kits_operator_registry_snapshot',{}),administratorId);
        if (!before || !await active(actorId,sessionId)) return inactive();
        const after = snapshot(await rpc('kits_operator_registry_snapshot',{}),administratorId);
        if (!after || after !== before || !await active(actorId,sessionId)) return inactive();
        return {active:true,generation:generation(after)};
      } catch { return inactive(); }
    },
  });
}
