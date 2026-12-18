import {createHash} from 'node:crypto';
// Per-process defense-in-depth only; a shared gateway limiter keyed by a
// trustworthy client identity/IP is required in front of a multi-instance service.
// The map stores token hashes, never bearer tokens. At capacity it fails closed.
export function createInMemoryAdsLimiter({maxRequests=60,windowMs=60000,maxKeys=10000,now=Date.now}={}) {
 if(!Number.isSafeInteger(maxRequests)||maxRequests<1||!Number.isSafeInteger(windowMs)||windowMs<1000||!Number.isSafeInteger(maxKeys)||maxKeys<1||typeof now!=='function')throw TypeError('invalid_config');
 const buckets=new Map();
 return async ({token})=>{
  if(typeof token!=='string'||!token||token.length>8192)return false;
  const t=now();if(!Number.isFinite(t))return false;
  for(const [k,v] of buckets)if(v.until<=t)buckets.delete(k);
  const key=createHash('sha256').update(token).digest('hex');let bucket=buckets.get(key);
  if(!bucket){if(buckets.size>=maxKeys)return false;bucket={until:t+windowMs,count:0};buckets.set(key,bucket);}
  if(bucket.count>=maxRequests)return false;bucket.count++;return true;
 };
}
