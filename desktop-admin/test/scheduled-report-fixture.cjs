'use strict';
const {actorId,sessionId,connectionId,other}=require('./performance-report-fixture.cjs');
const at=time=>Date.parse('2026-12-01T'+time+'+09:00');
function scheduleRecord(patch={}){return {schemaVersion:1,armId:other,actorId,sessionId,scope:{connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-product'},profileId:other,profileRevision:1,profileFingerprint:'a'.repeat(64),ruleId:other,ruleVersion:1,controlVersion:1,settingsFingerprint:'b'.repeat(64),windows:[{day:1,startMinute:765,endMinute:1080}],schedule:{mode:'dated',startDate:'2026-12-01',endDate:'2026-12-01',endAction:'stop_ad'},phase:'running',reason:null,armedAtMs:at('10:00:00'),updatedAtMs:at('18:00:00'),lastBoundaryAtMs:null,pendingOperationId:null,...patch};}
module.exports={scheduleRecord};
