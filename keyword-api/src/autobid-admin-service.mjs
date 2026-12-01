import {createAutobidDelegatedNaverCatalog} from './autobid-delegated-naver-catalog.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {createAutobidAdminSupabaseAuthority} from './autobid-admin-supabase-authority.mjs';

const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const paths = new Set(['/api/admin/session', '/api/admin/catalog']);

/** Concrete Auth/registry RPC composition; authority cannot be overridden by
 * caller-supplied verifier callbacks. No RPC/client is created implicitly. */
export function createAutobidAdminSupabaseService(options={}) {
  if (options.enabled !== true) return createAutobidAdminService();
  const authority = createAutobidAdminSupabaseAuthority(options);
  return createAutobidAdminService({...options, ...authority});
}

/** Server composition; no listener, production configuration or live transport.
 * verifySession must authenticate the token AND check its live auth session,
 * returning {id,sessionId,expiresAtMs} from those verified token claims.
 * administratorState must read the trusted administrator registry and return
 * {active:true,generation:UUID}; generation changes on removal/reinstatement.
 * trustedAdminActorId is the configured kitsnode application identity, NOT the
 * Naver operator customer ID or a username supplied by a desktop renderer.
 * Binding/store callbacks must independently revalidate session and delegation.
 */
export function createAutobidAdminService({enabled=false, origin, trustedAdminActorId,
  verifySession, administratorState, allowRequest, authorize, resolveConnection,
  getOperatorCredentials, fetcher, now=Date.now,onProductsVerified}={}) {
  if (enabled !== true) return async () => new Response(null, {status:404, headers:{'cache-control':'no-store'}});
  let url; try { url = new URL(origin); } catch { throw TypeError('invalid_configuration'); }
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || !uuid(trustedAdminActorId)
    || ![verifySession, administratorState, allowRequest, authorize, resolveConnection, getOperatorCredentials, fetcher, now].every(x => typeof x === 'function')) throw TypeError('invalid_configuration');
  const adminId = trustedAdminActorId.toLowerCase();
  const verifiedAdmin = async token => {
    const value = await verifySession(token);
    if (!uuid(value?.id) || !uuid(value?.sessionId) || value.id.toLowerCase() !== adminId
      || !Number.isSafeInteger(value.expiresAtMs) || value.expiresAtMs <= 0) return null;
    const actor = {id:value.id, sessionId:value.sessionId, expiresAtMs:value.expiresAtMs};
    const authority = await administratorState({actorId:actor.id, sessionId:actor.sessionId});
    const checkedAt = now();
    if (authority?.active !== true || !uuid(authority.generation) || !Number.isSafeInteger(checkedAt)
      || checkedAt < 0 || checkedAt >= actor.expiresAtMs) return null;
    return {...actor, generation:authority.generation};
  };
  const catalog = createAutobidDelegatedNaverCatalog({enabled:true, verifySession:verifiedAdmin,
    authorize, resolveConnection, getOperatorCredentials, fetcher, now,onProductsVerified});
  return async request => {
    const headers = {'content-type':'application/json', 'cache-control':'no-store',
      'x-content-type-options':'nosniff', 'access-control-allow-origin':origin, vary:'Origin'};
    const reply = (status, body) => new Response(JSON.stringify(body), {status, headers});
    let target; try { target = new URL(request.url); } catch { return reply(404, {ok:false}); }
    if (!paths.has(target.pathname) || target.search || target.hash) return reply(404, {ok:false});
    if (request.headers.get('origin') !== origin) return reply(403, {ok:false});
    if (request.method === 'OPTIONS') return new Response(null, {status:204, headers:{...headers,
      'access-control-allow-methods':'POST, OPTIONS', 'access-control-allow-headers':'Authorization, Content-Type'}});
    if (request.method !== 'POST') return reply(405, {ok:false});
    const token = /^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization') || '')?.[1];
    if (!token) return reply(401, {ok:false});
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') || '')) return reply(400, {ok:false});
    let body; try { body = await readStrictRequestJson(request, 2048); } catch { return reply(400, {ok:false}); }
    const sessionOnly = target.pathname === '/api/admin/session';
    if (sessionOnly && !exact(body, [])) return reply(400, {ok:false});
    try {
      const before = await verifiedAdmin(token);
      if (!before) return reply(401, {ok:false});
      if (await allowRequest(before.id) !== true) return reply(429, {ok:false});
      const result = sessionOnly ? null : await catalog(token, body, {signal:request.signal});
      const after = await verifiedAdmin(token);
      if (!after || before.id !== after.id || before.sessionId !== after.sessionId || before.generation !== after.generation) return reply(401, {ok:false});
      if (sessionOnly) return reply(200, {ok:true, actorId:after.id, sessionId:after.sessionId, administratorActive:true, sessionActive:true});
      if (!result?.ok) return reply(result?.reason === 'invalid_input' ? 400 : result?.reason === 'unavailable' ? 503 : 409, {ok:false});
      return reply(200, result);
    } catch { return reply(503, {ok:false}); }
  };
}
