export const isolatedRankCollectorId='desktop-isolated-pc-v1';
export const chromeRankCollectorId='chrome-existing-pc-v1';
export const validConfiguredRankCollectorId=id=>[isolatedRankCollectorId,chromeRankCollectorId].includes(id);
const validSecret=key=>typeof key==='string'&&/^[A-Za-z0-9_-]{43}$/.test(key)&&Buffer.from(key,'base64url').length===32&&Buffer.from(key,'base64url').toString('base64url')===key;

/** Protected server configuration only. No renderer source selector or secret
 * alias: a Chrome key never authenticates an isolated collector (or vice versa).
 * Existing deployments remain isolated until an explicit source selection. */
export function readRankCollectorSourceConfig(env={}){
 const collectorId=env.KITS_ADMIN_RANK_COLLECTOR_SOURCE??isolatedRankCollectorId;
 if(!validConfiguredRankCollectorId(collectorId))throw Error('invalid_rank_source_configuration');
 const isolated=env.KITS_ADMIN_RANK_COLLECTOR_SECRET,chrome=env.KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET;
 if(collectorId===chromeRankCollectorId&&(!validSecret(chrome)||chrome===isolated))throw Error('invalid_rank_source_configuration');
 const selected=collectorId===chromeRankCollectorId?chrome:isolated;
 return Object.freeze({collectorId,getCollectorSecret:async id=>id===collectorId&&validSecret(selected)?selected:null});
}

/** Trusted dependency registry used by source issue/ingest and profile readiness.
 * Source IDs remain labels until the protected resolver supplies their key. */
export function createRankCollectorSourceRegistry({collectorId=isolatedRankCollectorId,getCollectorSecret}={}){
 if(!validConfiguredRankCollectorId(collectorId)||typeof getCollectorSecret!=='function')throw TypeError('invalid_rank_source_configuration');
 const getSecret=async id=>{if(id!==collectorId)return null;try{const key=await getCollectorSecret(id);return validSecret(key)?key:null;}catch{return null;}};
 return Object.freeze({collectorId,getSecret,isRegistered:async id=>(await getSecret(id))!==null,ready:async()=>(await getSecret(collectorId))!==null});
}
