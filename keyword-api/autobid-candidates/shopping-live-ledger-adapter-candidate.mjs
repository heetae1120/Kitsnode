// Test/review adapter only. The caller supplies a private service database
// transport. It is never imported by production routes or mock scheduler.
export function createLiveLedgerStoreCandidate({enabled=false,db,attemptId,ruleId,slotId,ruleVersion}={}){
 if(!db||!['reserve','markSending','finish'].every(k=>typeof db[k]==='function'))throw TypeError('invalid_dependencies');
 const fixed={attemptId,ruleId,slotId,ruleVersion};
 return Object.freeze({
  async claim(x){if(!enabled||x?.ruleId!==ruleId)return null;return db.reserve(fixed)},
  async markSending(x){if(!enabled||x?.attemptId!==attemptId||x?.ruleVersion!==ruleVersion)return false;return db.markSending({...fixed,beforeBid:x.beforeBid,afterBid:x.proposedBid})},
  async finish(x){if(!enabled||x?.attemptId!==attemptId)return false;return db.finish({attemptId,status:x.status})},
 });
}
