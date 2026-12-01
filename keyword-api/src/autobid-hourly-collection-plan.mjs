// Pure planning candidate: no timer, network, credentials or database. The caller
// must authorize the advertiser/target and atomically persist each snapshot.
// The provider horizon and refresh interval are policy inputs, not proof of API
// availability or of purchase-conversion attribution. A missing hour is never 0.
const DAY=86400000, KST=32400000;
const dateOK=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const day=x=>Date.parse(x+'T00:00:00Z');
const stamp=x=>Number.isSafeInteger(x)&&x>=0;
const add=(x,n)=>new Date(day(x)+n*DAY).toISOString().slice(0,10);

/**
 * Build one bounded KST date collection plan for a single trusted target.
 * recentDays is the provider's *verified inclusive day* horizon; refreshMs
 * sets how often successful snapshots and errors are retried. Old dates never
 * become zero. Records are metadata for whole-day snapshots, not individual
 * hours; recorded does not imply complete/final data. A caller must enforce
 * leases, permissions, quotas and transactional writes independently.
 */
export function planHourlyCollection({enabled=false,nowMs,since,recentDays=7,refreshMs=21600000,records=[]}={}){
 if(enabled!==true)return {status:'disabled',tasks:[],expired:[]};
 if(!stamp(nowMs)||nowMs>8640000000000000-KST||!dateOK(since)||!Number.isInteger(recentDays)||recentDays<1||recentDays>7||!Number.isSafeInteger(refreshMs)||refreshMs<3600000||refreshMs>DAY||!Array.isArray(records))return {status:'invalid',tasks:[],expired:[]};
 const today=new Date(nowMs+KST).toISOString().slice(0,10), count=(day(today)-day(since))/DAY+1;
 if(!Number.isInteger(count)||count<1||count>366||records.length>count)return {status:'invalid',tasks:[],expired:[]};
 const byDate=new Map();
 for(const r of records){
  if(!r||!dateOK(r.date)||r.date<since||r.date>today||byDate.has(r.date)||!['observed','no_data','unavailable'].includes(r.status)||!stamp(r.lastAttemptMs)||r.lastAttemptMs>nowMs||!(r.lastSuccessMs===null||stamp(r.lastSuccessMs)&&r.lastSuccessMs<=r.lastAttemptMs)||((r.status==='observed'||r.status==='no_data')&&r.lastSuccessMs!==r.lastAttemptMs))return {status:'invalid',tasks:[],expired:[]};
  byDate.set(r.date,r);
 }
 const cutoff=add(today,1-recentDays),tasks=[],expired=[];
 for(let i=0;i<count;i++){
  const date=add(since,i), record=byDate.get(date);
  if(date<cutoff){expired.push({date,status:record?.lastSuccessMs===null||!record?'never_collected':'snapshot_recorded'});continue}
  // Oldest eligible days first: they leave the provider window soonest.
  if(!record||nowMs-record.lastAttemptMs>=refreshMs)tasks.push({date,reason:!record?'missing':record.status==='unavailable'?'retry':'refresh'});
 }
 return {status:'ready',timezone:'Asia/Seoul',today,cutoff,tasks,expired};
}
