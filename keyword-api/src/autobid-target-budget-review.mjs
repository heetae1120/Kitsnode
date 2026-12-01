// Pure review calculation. No network, credentials, persistence, timer, alert or
// bid/advertising change. Values MUST be loaded from independently authenticated
// server-side account, target, rule and provider evidence. This function checks
// their shape/binding, not their provenance or authority. A timestamp of API
// receipt alone is not evidence of provider coverage.
const DAY=86400000,KST=32400000;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const account=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const targetId=(kind,id)=>typeof id==='string'&&new RegExp(`^${kind==='product'?'nad':'nkw'}-[A-Za-z0-9-]{1,100}$`).test(id);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-KST;
const amount=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
const maxAge=x=>Number.isSafeInteger(x)&&x>0&&x<=7*DAY;
const day=x=>new Date(x+KST).toISOString().slice(0,10);
const out=(status,reason,extra={})=>Object.freeze({mode:'review',execution:'disabled',budgetEnforced:false,status,reason,...extra});

/**
 * A caller supplies independently authenticated target and trusted server clock.
 * snapshot covers ONE target's KST day from its start until dataThroughMs; it
 * must come from a verified source contract, not an assumed interpretation of
 * provider metadata. An UNKNOWN result does not select stop/continue/restart:
 * that policy has not been decided. maxObservationAgeMs and maxCoverageLagMs
 * must be explicitly supplied from verified product policy, never guessed here.
 * Results may still understate real spend even when the source is recent.
 */
export function reviewTargetDailyBudget({enabled=false,target,budgetWon,nowMs,snapshot,maxObservationAgeMs,maxCoverageLagMs}={}){
 if(enabled!==true)return out('blocked','disabled');
 if(!target||!uuid(target.connectionId)||!account(target.customerId)||!['product','keyword'].includes(target.kind)||!targetId(target.kind,target.targetId)||!time(nowMs)||!Number.isSafeInteger(budgetWon)||budgetWon<0||budgetWon>1000000000)return out('unknown','invalid_context');
 const date=day(nowMs),startMs=Date.parse(`${date}T00:00:00.000Z`)-KST;
 const base={target:{connectionId:target.connectionId,customerId:target.customerId,kind:target.kind,targetId:target.targetId},date,timezone:'Asia/Seoul',currency:'KRW',budgetWon};
 // A zero target limit is already reached without inventing zero spend.
 if(budgetWon===0)return out('limit_reached','zero_budget',{...base,observedSpendWon:null,wouldStop:true,wouldWarn:true,lagMs:null,spendMayBeDelayed:true});
 if(!maxAge(maxObservationAgeMs)||!maxAge(maxCoverageLagMs))return out('unknown','freshness_policy_unavailable',base);
 if(!snapshot||snapshot.status!=='observed'||snapshot.source!=='naver_stats'||snapshot.connectionId!==target.connectionId||snapshot.customerId!==target.customerId||snapshot.kind!==target.kind||snapshot.targetId!==target.targetId||snapshot.date!==date||snapshot.currency!=='KRW'||snapshot.coverage!=='day_start_to_data_through'||!amount(snapshot.spendWon)||!time(snapshot.observedAtMs)||!time(snapshot.dataThroughMs)||snapshot.dataThroughMs<startMs||snapshot.dataThroughMs>snapshot.observedAtMs||snapshot.observedAtMs>nowMs)return out('unknown','spend_unverified',base);
 const observationAgeMs=nowMs-snapshot.observedAtMs,lagMs=nowMs-snapshot.dataThroughMs;
 if(observationAgeMs>maxObservationAgeMs||lagMs>maxCoverageLagMs)return out('unknown','spend_stale',{...base,observationAgeMs,lagMs,spendMayBeDelayed:true});
 const reached=snapshot.spendWon>=budgetWon;
 return out(reached?'limit_reached':'under_limit',reached?'budget_reached':'below_budget',{...base,observedSpendWon:snapshot.spendWon,observationAgeMs,lagMs,spendMayBeDelayed:true,wouldStop:reached,wouldWarn:reached});
}
