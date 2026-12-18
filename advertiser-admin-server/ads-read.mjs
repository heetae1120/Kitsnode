// Unmounted read-only service. Every dependency must be a trusted server-side adapter.
// Kitsnode Auth is shared, but company membership and ad connections form a
// separate authorization boundary. Never treat identity, Customer ID, or a
// browser-provided connection ID as proof of company or account access.
export const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0,10) === v;
const amount = v => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
const count = v => v === null || (Number.isSafeInteger(v) && v >= 0);
const denied = () => ({ status: 'unavailable', reason: 'access_denied' });
const fail = reason => ({ status: 'unavailable', reason });
export const authOk = (a, actorId, companyId, connectionId, now) => a && a.actorId === actorId && a.companyId === companyId && a.connectionId === connectionId && a.companyStatus === 'active' && a.membershipStatus === 'active' && a.canReadAds === true && a.approvalStatus === 'approved' && uuid(a.approvalProofId) && typeof a.approvalProofExpiresAt === 'string' && Number.isFinite(Date.parse(a.approvalProofExpiresAt)) && Date.parse(a.approvalProofExpiresAt) > now && a.sourceActive === true && a.sourceReadAllowed === true && (a.expiresAt === null || (typeof a.expiresAt === 'string' && Number.isFinite(Date.parse(a.expiresAt)) && Date.parse(a.expiresAt) > now)) && typeof a.bindingFingerprint === 'string' && /^[a-f0-9]{64}$/i.test(a.bindingFingerprint) && Number.isSafeInteger(a.revision) && a.revision >= 0;
export const sameAuth = (a, b) => ['actorId','companyId','connectionId','companyStatus','membershipStatus','canReadAds','approvalStatus','approvalProofId','approvalProofExpiresAt','sourceActive','sourceReadAllowed','expiresAt','bindingFingerprint','revision'].every(k => a[k] === b[k]);
function cleanRow(row, input, auth) {
 if (!row || row.connection_id !== input.connectionId || row.binding_fingerprint !== auth.bindingFingerprint || !date(row.metric_date) || row.metric_date < input.since || row.metric_date > input.until || typeof row.product_id !== 'string' || !/^nad-[a-z0-9-]{1,100}$/i.test(row.product_id) || !Number.isSafeInteger(row.observed_at_ms) || row.observed_at_ms < 0) throw Error('invalid_row');
 const p = row.payload;
 if (!p || !['observed','no_data'].includes(p.status) || !Array.isArray(p.hours) || p.hours.length > 24 || (p.status === 'no_data' && p.hours.length) || (p.status === 'observed' && !p.hours.length)) throw Error('invalid_row');
 const seen = new Set();
 const hours = p.hours.map(h => {
  if (!h || !Number.isInteger(h.hour) || h.hour < 0 || h.hour > 23 || seen.has(h.hour) || ![h.impressions,h.clicks,h.purchases].every(count) || ![h.spendWon,h.purchaseRevenue].every(amount) || !['purchase','unknown'].includes(h.conversionType)) throw Error('invalid_row');
  seen.add(h.hour);
  return { hour:h.hour, impressions:h.impressions, clicks:h.clicks, spendWon:h.spendWon, purchases:h.conversionType === 'purchase' ? h.purchases : null, purchaseRevenue:h.conversionType === 'purchase' ? h.purchaseRevenue : null, conversionType:h.conversionType, roas:null };
 });
 return {productId:row.product_id,date:row.metric_date,observedAt:new Date(row.observed_at_ms).toISOString(),status:p.status,hours};
}
export function createAdvertiserAdsReader({verifySession,getAuthorization,readRows,now=Date.now}={}) {
 if (![verifySession,getAuthorization,readRows,now].every(f=>typeof f==='function')) throw TypeError('invalid_dependencies');
 return async function read(input) {
  if (!input || typeof input.accessToken !== 'string' || input.accessToken.length < 1 || input.accessToken.length > 8192 || !uuid(input.companyId) || !uuid(input.connectionId) || !date(input.since) || !date(input.until) || input.since > input.until || Date.parse(input.until)-Date.parse(input.since) > 30*86400000) return fail('invalid_request');
  try {
   const identity = await verifySession(input.accessToken);
   if (!uuid(identity?.id)) return denied();
   const auth = await getAuthorization({actorId:identity.id,companyId:input.companyId,connectionId:input.connectionId});
   if (!authOk(auth,identity.id,input.companyId,input.connectionId,now())) return denied();
   // The source reader MUST apply equality filters for the connection AND binding
   // fingerprint and range itself; independently validate every returned row.
   const rows = await readRows({connectionId:auth.connectionId,bindingFingerprint:auth.bindingFingerprint,since:input.since,until:input.until,limit:1001});
   if (!Array.isArray(rows) || rows.length > 1000) return fail('result_too_large');
   const cleaned = rows.map(row=>cleanRow(row,input,auth));
   const identityAgain = await verifySession(input.accessToken);
   if (identityAgain?.id !== identity.id) return denied();
   const latest = await getAuthorization({actorId:identity.id,companyId:input.companyId,connectionId:input.connectionId});
   if (!authOk(latest,identity.id,input.companyId,input.connectionId,now()) || !sameAuth(auth,latest)) return denied();
   return {status:'ok',coverage:'unverified',roasAvailable:false,period:{since:input.since,until:input.until},rows:cleaned};
  } catch { return fail('unavailable'); }
 };
}
