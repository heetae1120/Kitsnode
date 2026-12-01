// Isolated candidate only. The application must not mount this service until its
// trusted database store and read-only provider have been independently reviewed.
import { performance } from 'node:perf_hooks';

const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id = (x, p) => typeof x === 'string' && new RegExp(`^${p}-[A-Za-z0-9-]{1,96}$`).test(x);
const account = x => typeof x === 'string' && /^[1-9][0-9]{0,15}$/.test(x);
const fail = reason => ({ ok: false, reason });
const unique = (rows, key) => new Set(rows.map(x => x[key])).size === rows.length;
const validRows = (r, key, prefix, check) => r?.ok === true && Array.isArray(r.data) && r.data.length <= 10000 && r.data.every(x => x && id(x[key], prefix) && check(x)) && unique(r.data, key);

/**
 * Trusted store contract (not implemented here): begin() reads active session,
 * operator assignment, owner and connection. issue() repeats those checks under
 * locks in ONE transaction and inserts an attestation with a DB-clock expiry of
 * at most 60 seconds, only for the exact binding and revision. It must reject a
 * read that started more than 60 seconds ago using a DB-issued begin ticket.
 * Issuance alone authorizes no write; the rule-save transaction consumes the
 * attestation once while rechecking the same access and connection. All store
 * methods and the reader factory are server-only; never accept them from HTTP.
 */
export function createAutobidTargetProof({ enabled = false, verifySession, store, readerForBinding, monotonicNow = () => performance.now() } = {}) {
 if (enabled !== true) return async () => fail('disabled');
 if (typeof verifySession !== 'function' || typeof store?.begin !== 'function' || typeof store?.issue !== 'function' || typeof readerForBinding !== 'function' || typeof monotonicNow !== 'function') throw TypeError('invalid_dependencies');
 return async (token, input) => {
  try {
   if (!input || Object.keys(input).sort().join(',') !== 'campaignId,connectionId,groupId,productId' || !uuid(input.connectionId) || !id(input.campaignId,'cmp') || !id(input.groupId,'grp') || !id(input.productId,'nad')) return fail('invalid_input');
   const session = await verifySession(token);
   if (!uuid(session?.id) || !uuid(session?.sessionId)) return fail('unauthorized');
   const binding = await store.begin({ actorId: session.id, sessionId: session.sessionId, connectionId: input.connectionId });
   if (!binding || !uuid(binding.ownerId) || !uuid(binding.ticketId) || binding.connectionId !== input.connectionId || !account(binding.customerId) || !Number.isSafeInteger(binding.revision) || binding.revision < 0) return fail('unavailable');
   const started = monotonicNow();
   if (!Number.isFinite(started)) return fail('unavailable');
   const reader = await readerForBinding(binding);
   if (typeof reader?.campaigns !== 'function' || typeof reader?.adgroups !== 'function' || typeof reader?.shoppingAds !== 'function') return fail('unavailable');
   const campaigns = await reader.campaigns();
   if (!validRows(campaigns,'nccCampaignId','cmp', x => String(x.customerId) === binding.customerId) || !campaigns.data.some(x => x.nccCampaignId === input.campaignId && x.campaignTp === 'SHOPPING')) return fail('target_unverified');
   const groups = await reader.adgroups(input.campaignId);
   if (!validRows(groups,'nccAdgroupId','grp', x => String(x.customerId) === binding.customerId && x.nccCampaignId === input.campaignId) || !groups.data.some(x => x.nccAdgroupId === input.groupId && x.adgroupType === 'SHOPPING')) return fail('target_unverified');
   const products = await reader.shoppingAds(input.groupId);
   if (!validRows(products,'nccAdId','nad', x => String(x.customerId) === binding.customerId && x.nccAdgroupId === input.groupId) || !products.data.some(x => x.nccAdId === input.productId && x.type === 'SHOPPING_PRODUCT_AD')) return fail('target_unverified');
   const elapsed = monotonicNow() - started;
   if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > 60000) return fail('target_expired');
   const current = await verifySession(token);
   if (current?.id !== session.id || current?.sessionId !== session.sessionId) return fail('unauthorized');
   // issue performs the authoritative final transactional checks; no local or
   // client-provided clock is a substitute for the DB-issued ticket deadline.
   const issued = await store.issue({ ticketId: binding.ticketId, actorId: session.id, sessionId: session.sessionId, ownerId: binding.ownerId, connectionId: binding.connectionId, customerId: binding.customerId, revision: binding.revision, campaignId: input.campaignId, groupId: input.groupId, productId: input.productId });
   if (issued?.ok !== true || !uuid(issued.id)) return fail('unavailable');
   return { ok: true, attestationId: issued.id };
  } catch { return fail('unavailable'); }
 };
}
