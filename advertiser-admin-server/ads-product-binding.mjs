import { createHash } from 'node:crypto';

// REVIEW CANDIDATE — not connected to an operational endpoint. The autobid
// source computes a separate SHA-256 fingerprint for EACH product target. These
// field names and this order were read from autobid-performance-report.mjs;
// changing order or normalizing data would change the hash. Production use
// additionally requires an independently verified source read, an approval
// proof that captures authority_generation, and an end-to-end source test.
const keys = Object.freeze(['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration']);
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id = (value, prefix) => typeof value === 'string' && new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(value);
const numeric = x => typeof x === 'string' && /^[1-9][0-9]{0,15}$/.test(x);

export function fingerprintAutobidProduct(binding) {
 if (!binding || !uuid(binding.ownerId) || !uuid(binding.connectionId) || !id(binding.productId,'nad') || !id(binding.campaignId,'cmp') || !id(binding.groupId,'grp') || !numeric(binding.customerId) || !numeric(binding.adAccountId) || !Number.isSafeInteger(binding.connectionRevision) || binding.connectionRevision < 0 || !uuid(binding.delegationGeneration) || !uuid(binding.authorityGeneration)) throw new TypeError('invalid_binding');
 const snapshot = Object.fromEntries(keys.map(key => [key,binding[key]]));
 return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

// Input MUST come from an authorized source database query; never trust a
// browser-supplied target or allow Customer ID alone to establish ownership.
export function resolveVerifiedProductBinding({connection,target,now=Date.now()}={}) {
 if (!connection || !target || !Number.isFinite(now) || connection.active !== true || connection.read_allowed !== true || target.active !== true || target.connection_id !== connection.id || !uuid(connection.connection_generation) || target.connection_generation !== connection.connection_generation || target.delegation_generation !== connection.delegation_generation || typeof target.verified_until !== 'string' || !Number.isFinite(Date.parse(target.verified_until)) || Date.parse(target.verified_until) <= now) throw new TypeError('target_unverified');
 if (connection.delegation_expires_at !== null && (typeof connection.delegation_expires_at !== 'string' || !Number.isFinite(Date.parse(connection.delegation_expires_at)) || Date.parse(connection.delegation_expires_at) <= now)) throw new TypeError('delegation_expired');
 const revision=typeof connection.revision==='string' && /^(0|[1-9][0-9]*)$/.test(connection.revision) ? Number(connection.revision) : connection.revision;
 const binding={ownerId:connection.owner_id,connectionId:connection.id,productId:target.product_id,campaignId:target.campaign_id,groupId:target.group_id,customerId:connection.customer_id,adAccountId:connection.ad_account_id,connectionRevision:revision,delegationGeneration:connection.delegation_generation,authorityGeneration:connection.authority_generation};
 return {productId:binding.productId,fingerprint:fingerprintAutobidProduct(binding)};
}
