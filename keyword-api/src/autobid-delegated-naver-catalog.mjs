import {createAutobidAdminCatalog} from './autobid-admin-catalog.mjs';
import {createAccountResolver} from './naver-account-map.mjs';
import {createNaverAdReader} from './naver-ad-read.mjs';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const numeric = value => typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value);
const keys = ['ownerId', 'connectionId', 'customerId', 'connectionRevision', 'delegationGeneration', 'authorityGeneration'];
const valid = value => value && uuid(value.ownerId) && uuid(value.connectionId) && numeric(value.customerId)
  && Number.isSafeInteger(value.connectionRevision) && value.connectionRevision >= 0
  && uuid(value.delegationGeneration) && uuid(value.authorityGeneration) && value.readAllowed === true;
const matches = (current, expected) => valid(current) && keys.every(key => current[key] === expected[key]);
const denied = () => ({ok:false, code:'access_denied'});

/** Server-only composition, not an HTTP route. Both loaders are trusted server
 * dependencies: never implement them by echoing renderer claims.
 *
 * resolveConnection(binding) must independently revalidate the current session,
 * administrator, advertiser delegation and connection, returning the same
 * binding plus its Naver Ads adAccountId. getOperatorCredentials() returns the
 * centrally configured operator's {apiKey, secretKey, principalCustomerId}.
 * Advertiser-specific keys and credentials from input are never accepted.
 *
 * Explicit transport is required; construction cannot silently enable fetch.
 * Only GET methods are exposed. Provider read access is not proof of write
 * access or approval to change a bid. Existing catalog checks remain in force.
 */
export function createDelegatedNaverReaderFactory({enabled=false, resolveConnection, getOperatorCredentials, fetcher, now=Date.now, timeoutMs=8000, reuseAccountResolution=false}={}) {
  if (enabled !== true) return async () => null;
  if (![resolveConnection, getOperatorCredentials, fetcher, now].every(value => typeof value === 'function') || typeof reuseAccountResolution!=='boolean' || timeoutMs!==null&&(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)) throw TypeError('invalid_dependencies');
  return async (binding, {signal}={}) => {
    if (!valid(binding) || signal?.aborted) return null;
    const expected = Object.freeze(Object.fromEntries([...keys, 'readAllowed'].map(key => [key, binding[key]])));
    // One catalog request owns this reader. Reuse only its resolved provider
    // account and key snapshot, never a prior request's authorization or data.
    // Each hierarchy read still brackets GET with current DB authorization.
    let resolved;
    const transport = async (url, options) => {
      if (signal?.aborted) throw Error('cancelled');
      return fetcher(url, signal ? {...options, signal:options.signal?AbortSignal.any([signal, options.signal]):signal} : options);
    };
    const read = async (method, args) => {
      try {
        if (signal?.aborted) return {ok:false, code:'cancelled'};
        const row = await resolveConnection({...expected});
        if (!matches(row, expected) || !numeric(row.adAccountId)) return denied();
        // Snapshot before another await: a mutable repository result must not
        // switch the requested account while credentials are loading.
        const adAccountId = row.adAccountId;
        let reader=reuseAccountResolution&&resolved?.adAccountId===adAccountId?resolved.reader:null;
        if(!reader){
          const supplied = await getOperatorCredentials();
          const credentials = {apiKey:supplied?.apiKey, secretKey:supplied?.secretKey, principalCustomerId:supplied?.principalCustomerId};
          const resolve = createAccountResolver({...credentials, fetcher:transport, now, includeManagerAccounts:true, timeoutMs});
          const account = await resolve(adAccountId,{signal});
          if (signal?.aborted) return {ok:false, code:'cancelled'};
          if (!account.ok) return {ok:false, code:account.code};
          if (account.adAccountId !== adAccountId || account.customerId !== expected.customerId) return denied();
          // Stop dependent reads if the connection was revoked/rebound while
          // Naver was resolving delegated access. No write capability is inferred.
          const current = await resolveConnection({...expected});
          if (!matches(current, expected) || current.adAccountId !== adAccountId) return denied();
          reader = createNaverAdReader({apiKey:credentials.apiKey, secretKey:credentials.secretKey, customerId:expected.customerId, fetcher:transport, now, timeoutMs});
          if(reuseAccountResolution)resolved={adAccountId,reader};
        }
        const result = await reader[method](...args);
        if (signal?.aborted) return {ok:false, code:'cancelled'};
        const after = await resolveConnection({...expected});
        if (!matches(after, expected) || after.adAccountId !== adAccountId) return denied();
        return result;
      } catch {
        return {ok:false, code:'unavailable'};
      }
    };
    return Object.freeze(Object.fromEntries(['bizmoney', 'campaigns', 'adgroups', 'shoppingAds', 'keywords'].map(method => [method, (...args) => read(method, args)])));
  };
}

/** Complete read service with authenticated catalog authorization before and
 * after provider calls, hierarchy validation and sanitized renderer output. */
export function createAutobidDelegatedNaverCatalog({enabled=false, verifySession, authorize, resolveConnection, getOperatorCredentials, fetcher, now=Date.now,onProductsVerified}={}) {
  if (enabled !== true) return createAutobidAdminCatalog();
  // Interactive catalog reads wait for a response or caller cancellation. Other
  // consumers of the adapters keep their default bounded provider timeout.
  const readerForBinding = createDelegatedNaverReaderFactory({enabled:true, resolveConnection, getOperatorCredentials, fetcher, now, timeoutMs:null,reuseAccountResolution:true});
  return createAutobidAdminCatalog({enabled:true, verifySession, authorize, readerForBinding,onProductsVerified});
}
