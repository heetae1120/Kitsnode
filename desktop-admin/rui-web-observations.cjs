'use strict';
/** Current rendered-web evidence only. Absence in a partial scan is not OFF. */
function createWebObservationStore({ownsSnapshot,maxRecords=1000}={}){
 if(typeof ownsSnapshot!=='function')throw TypeError('invalid_web_evidence_owner');
 const rows=new Map();
 function record({session,scope,profile,capture,execution,runId,runStartAtMs,runEndAtMs,profileId,profileRevision}={}){
  const snapshot=capture;
  if(!session?.actorId||!session.sessionId||!scope?.connectionId||!scope.productId||!ownsSnapshot(snapshot)||snapshot?.sourceContract!=='naver_shopping_dom_shp_v1'||snapshot.status!=='observed'||!Number.isSafeInteger(snapshot.observedAtMs)||snapshot.keyword!==profile?.representativeKeyword||!Array.isArray(snapshot.ads))return false;
  const ad=snapshot.ads.find(item=>item.adId===scope.productId);
  const validRun=typeof runId==='string'&&/^[a-f0-9]{64}$/.test(runId)&&Number.isSafeInteger(runStartAtMs)&&Number.isSafeInteger(runEndAtMs)&&runStartAtMs<=snapshot.observedAtMs&&snapshot.observedAtMs<runEndAtMs;
  const key=[session.actorId,scope.connectionId,scope.productId,validRun?runId:'legacy'].join(':');
  const prior=rows.get(key);
  const first=prior?.firstWebObservedAtMs??(ad&&validRun?snapshot.observedAtMs:null);
  const firstRank=prior?.firstWebRank??(ad&&validRun?ad.rank:null);
  if(!rows.has(key)&&rows.size>=maxRecords)rows.delete(rows.keys().next().value);
  rows.set(key,{...(validRun?{runId,runStartAtMs,runEndAtMs,profileId,profileRevision,firstWebObservedAtMs:first,firstWebRank:firstRank}:{}),actorId:session.actorId,sessionId:session.sessionId,connectionId:scope.connectionId,productId:scope.productId,campaignId:scope.campaignId,groupId:scope.groupId,keyword:snapshot.keyword,device:snapshot.device,surface:snapshot.surface,observedAtMs:snapshot.observedAtMs,sourceContract:snapshot.sourceContract,coverage:'rendered_dom_only',searchedThroughRank:snapshot.searchedThroughRank,webState:ad?'observed':'not_seen_in_checked_range',rank:ad?.rank??null,automationRunning:execution?.running===true});
  return true;
 }
 function read({actorId,sessionId,connectionId}={}){
  return [...rows.values()].filter(r=>r.actorId===actorId&&r.sessionId===sessionId&&r.connectionId===connectionId).map(({sessionId,...r})=>({...r}));
 }
 return Object.freeze({record,read});
}
module.exports={createWebObservationStore};
