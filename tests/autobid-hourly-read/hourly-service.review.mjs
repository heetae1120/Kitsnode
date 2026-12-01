// Synthetic, default-off server candidate. Injected identity, authorization,
// readers and source-contract verifier are trusted server-only dependencies.
// No route, credential retrieval, provider contract or persistence is supplied.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const day=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const unavail=()=>Object.freeze({status:'unavailable'});
const copyBinding=(b,targetKey)=>{
 if(!b||b.targetKey!==targetKey||!uuid(b.connectionId)||!uuid(b.connectionGeneration)||!uuid(b.grantGeneration)||!['product','keyword'].includes(b.kind)||!id(b.targetId,b.kind==='product'?'nad':'nkw')||typeof b.accountId!=='string'||!/^[1-9][0-9]{0,15}$/.test(b.accountId))return null;
 return Object.freeze({targetKey,connectionId:b.connectionId,connectionGeneration:b.connectionGeneration,grantGeneration:b.grantGeneration,kind:b.kind,targetId:b.targetId,accountId:b.accountId});
};
const same=(a,b)=>!!a&&!!b&&Object.keys(a).every(k=>a[k]===b[k]);
const actor=x=>x&&uuid(x.adminId)&&uuid(x.sessionId)?Object.freeze({adminId:x.adminId,sessionId:x.sessionId}):null;
// The injected authority operation must verify session, admin, connection and
// delegation as ONE atomic operation in the authoritative store, including
// expiry after all locks. Separate session and target lookups are insufficient.
const authority=(result,key)=>{const a=actor(result?.actor),b=copyBinding(result?.binding,key);return a&&b?Object.freeze({actor:a,binding:b}):null;};
export function createHourlyService({enabled=false,authorizeSnapshot,createReaders,verifySourceContract,now=Date.now}={}){
 if(enabled!==true)return Object.freeze({read:async()=>unavail()});
 if(![authorizeSnapshot,createReaders,verifySourceContract,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 return Object.freeze({read:async(context,input)=>{try{
  if(!input||typeof input!=='object'||Array.isArray(input))return unavail();
  const request=Object.freeze({...input});if(Object.keys(request).sort().join(',')!=='day,targetKey'||!uuid(request.targetKey)||!day(request.day))return unavail();
  const n=now();if(!Number.isSafeInteger(n)||n<0||n>8640000000000000-32400000||request.day>new Date(n+32400000).toISOString().slice(0,10))return unavail();
  const initial=authority(await authorizeSnapshot(context,request.targetKey),request.targetKey);if(!initial)return unavail();
  const {actor:session,binding}=initial;
  const readers=await createReaders(binding);if(typeof readers?.daily?.read!=='function'||typeof readers?.hourly?.read!=='function')return unavail();
  const [rawDaily,rawHourly]=await Promise.all([readers.daily.read({targetId:binding.targetId,since:request.day,until:request.day}),readers.hourly.read({targetId:binding.targetId,day:request.day})]);
  // Freeze the exact values before asynchronous source and authority checks.
  const daily=Object.freeze({status:rawDaily?.status,source:rawDaily?.source,targetId:rawDaily?.targetId,period:Object.freeze({since:rawDaily?.period?.since,until:rawDaily?.period?.until}),metrics:Object.freeze({cost:rawDaily?.metrics?.cost})});
  const hourly=Object.freeze({status:rawHourly?.status,source:rawHourly?.source,targetId:rawHourly?.targetId,day:rawHourly?.day,hours:Array.isArray(rawHourly?.hours)&&rawHourly.hours.length<=24?Object.freeze(rawHourly.hours.map(h=>Object.freeze({hour:h?.hour,cost:h?.cost,purchases:h?.purchases,revenue:h?.revenue}))):null});
  // No interpretation of raw provider cutoff/completion or purchase values is
  // assumed. Each assertion requires an independently verified source contract.
  const rawContract=await verifySourceContract({binding,day:request.day,daily,hourly});
  const contract=Object.freeze({dailyCost:rawContract?.dailyCost===true,hourlyCost:rawContract?.hourlyCost===true,hourlyTimezone:rawContract?.hourlyTimezone,purchaseCount:rawContract?.purchaseCount===true,purchaseRevenue:rawContract?.purchaseRevenue===true});
  const final=authority(await authorizeSnapshot(context,request.targetKey),request.targetKey);
  if(!final||!same(session,final.actor)||!same(binding,final.binding))return unavail();
  let aggregate=unavail();
  if(contract?.dailyCost===true&&daily?.status==='observed'&&daily.source==='naver_stats'&&daily.targetId===binding.targetId&&daily.period?.since===request.day&&daily.period?.until===request.day&&number(daily.metrics?.cost))aggregate=Object.freeze({status:'observed',cost:daily.metrics.cost});
  if(contract?.hourlyCost!==true||contract?.hourlyTimezone!=='Asia/Seoul'||hourly?.status!=='observed'||hourly.source!=='naver_stats'||hourly.targetId!==binding.targetId||hourly.day!==request.day||!Array.isArray(hourly.hours)||hourly.hours.length>24)return Object.freeze({status:aggregate.status==='observed'?'observed':'unavailable',day:request.day,aggregate,hourly:unavail(),delay:'unknown',source:'naver_stats'});
  const map=new Map();for(const h of hourly.hours){if(!h||!Number.isInteger(h.hour)||h.hour<0||h.hour>23||map.has(h.hour)||!(h.cost===null||number(h.cost)))return unavail();const purchases=contract.purchaseCount===true&&Number.isSafeInteger(h.purchases)&&h.purchases>=0?h.purchases:null;const revenue=contract.purchaseRevenue===true&&number(h.revenue)?h.revenue:null;const roas=h.cost>0&&revenue!==null?revenue/h.cost*100:null;if(roas!==null&&!Number.isFinite(roas))return unavail();map.set(h.hour,Object.freeze({hour:h.hour,cost:h.cost,purchases,revenue,roasPercent:roas}));}
  const hours=Array.from({length:24},(_,hour)=>map.get(hour)||Object.freeze({hour,cost:null,purchases:null,revenue:null,roasPercent:null}));
  return Object.freeze({status:'observed',day:request.day,aggregate,hourly:Object.freeze({status:'observed',hours:Object.freeze(hours)}),delay:'unknown',source:'naver_stats'});
 }catch{return unavail()}}});
}
