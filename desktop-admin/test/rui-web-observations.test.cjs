'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {createWebObservationStore}=require('../rui-web-observations.cjs');
test('current owned web snapshot is scoped and retains checked-range absence',()=>{
 const capture={sourceContract:'naver_shopping_dom_shp_v1',status:'observed',observedAtMs:1000,keyword:'fixture',device:'PC',surface:'SHOPPING_SEARCH',searchedThroughRank:100,ads:[]};
 const store=createWebObservationStore({ownsSnapshot:v=>v===capture});
 const args={session:{actorId:'actor',sessionId:'session',token:'never-export'},scope:{connectionId:'connection',productId:'nad-fixture',groupId:'grp-fixture'},profile:{representativeKeyword:'fixture'},capture,execution:{running:true}};
 assert.equal(store.record(args),true);assert.equal(store.read({actorId:'actor',sessionId:'other',connectionId:'connection'}).length,0);
 const result=store.read({actorId:'actor',sessionId:'session',connectionId:'connection'});assert.equal(result[0].webState,'not_seen_in_checked_range');assert.equal(JSON.stringify(result).includes('never-export'),false);
 capture.ads=[{adId:'nad-fixture',rank:3}];store.record(args);assert.equal(store.read({actorId:'actor',sessionId:'session',connectionId:'connection'})[0].rank,3);
 assert.equal(store.record({...args,capture:{...capture}}),false);
});
