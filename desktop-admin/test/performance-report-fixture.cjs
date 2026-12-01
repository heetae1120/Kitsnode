'use strict';
const {createHash}=require('node:crypto');
const {renderAutobidPerformanceReportHtml}=require('../report-html.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const now=Date.parse('2026-12-02T12:00:00Z');
function report({connection=connectionId,productId='nad-product',mode='partial'}={}){
 const slots=Array.from({length:24},(_,hour)=>{const observed=mode==='observed'||mode==='partial'&&hour===0;return {date:'2026-12-01',hour,observed,cost:observed?100:null,purchaseRevenue:observed?200:null,roas:observed?200:null};});
 const total=mode==='observed'?{expectedHours:24,observedHours:24,cost:2400,purchaseRevenue:4800,roas:200}:{expectedHours:24,observedHours:mode==='partial'?1:0,cost:null,purchaseRevenue:null,roas:null};
 const value={version:1,scope:{connectionId:connection,productId,accountSuffix:'0202',bindingFingerprint:'a'.repeat(64)},generatedAtMs:now,metrics:{since:'2026-12-01',until:'2026-12-01',timezone:'Asia/Seoul',slots,total,byHour:slots.map(row=>({hour:row.hour,expectedHours:1,observedHours:row.observed?1:0,cost:row.cost,purchaseRevenue:row.purchaseRevenue,roas:row.roas}))},sources:[{date:'2026-12-01',status:mode==='no_data'?'no_data':'observed',observedAtMs:now,source:'naver_searchad_stats',currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,sourceTimes:{compTm:'202612020000',cycleBaseTm:null}}],budgetEligible:false,coverage:'unverified',delivery:'manual_review',warnings:['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields']};
 return rehash(value);
}
function rehash(value){const {id,...material}=value;return {...material,id:createHash('sha256').update(JSON.stringify(material)).digest('hex')};}
function response(value=report(),status='partial',html=renderAutobidPerformanceReportHtml(value)){return Response.json({ok:true,status,report:value,html});}
module.exports={actorId,sessionId,connectionId,other,now,report,rehash,response};
