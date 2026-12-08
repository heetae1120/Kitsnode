import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readRankCollectorSourceConfig,createRankCollectorSourceRegistry,isolatedRankCollectorId as isolated,chromeRankCollectorId as chrome} from './autobid-rank-source-config.mjs';
import {createRankCollectorSigner,createRankCollectorEnvelopeVerifier} from './autobid-rank-collector-auth.mjs';

test('source selection remains isolated by default and Chrome requires explicit independent canonical key',async()=>{
 const isoKey=randomBytes(32).toString('base64url'),chromeKey=randomBytes(32).toString('base64url');
 const old=readRankCollectorSourceConfig({KITS_ADMIN_RANK_COLLECTOR_SECRET:isoKey,KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET:chromeKey});assert.equal(old.collectorId,isolated);assert.equal(await old.getCollectorSecret(isolated),isoKey);assert.equal(await old.getCollectorSecret(chrome),null);
 const selected=readRankCollectorSourceConfig({KITS_ADMIN_RANK_COLLECTOR_SOURCE:chrome,KITS_ADMIN_RANK_COLLECTOR_SECRET:isoKey,KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET:chromeKey});assert.equal(await selected.getCollectorSecret(chrome),chromeKey);assert.equal(await selected.getCollectorSecret(isolated),null);assert.equal(JSON.stringify(selected).includes(chromeKey),false);
 for(const key of [undefined,'renderer',isoKey])assert.throws(()=>readRankCollectorSourceConfig({KITS_ADMIN_RANK_COLLECTOR_SOURCE:chrome,KITS_ADMIN_RANK_COLLECTOR_SECRET:isoKey,KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET:key}),/invalid_rank_source_configuration/);
 assert.throws(()=>readRankCollectorSourceConfig({KITS_ADMIN_RANK_COLLECTOR_SOURCE:'renderer-selected'}));
 assert.equal(await readRankCollectorSourceConfig({}).getCollectorSecret(isolated),null);
});

test('registered readiness and HMAC provenance are bound only to selected native source',async()=>{
 const keys={[isolated]:randomBytes(32).toString('base64url'),[chrome]:randomBytes(32).toString('base64url')},now=Date.now(),capture={ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'보조배터리',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:now,coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:'nad-one',rank:1,slotRank:2,shoppingProductId:'12345'}]};
 const challenge={id:randomUUID(),nonce:randomBytes(32).toString('base64url'),collectorId:chrome,connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:randomUUID(),profileRevision:1,keyword:'보조배터리',device:'PC',surface:'SHOPPING_SEARCH',bid:600,issuedAtMs:now,expiresAtMs:now+90000,sourceContract:'naver_shopping_dom_shp_v1'};
 for(const collectorId of [isolated,chrome]){const registry=createRankCollectorSourceRegistry({collectorId,getCollectorSecret:async id=>keys[id]});assert.equal(await registry.ready(),true);assert.equal(await registry.isRegistered(collectorId),true);assert.equal(await registry.isRegistered(collectorId===chrome?isolated:chrome),false);}
 const registry=createRankCollectorSourceRegistry({collectorId:chrome,getCollectorSecret:async id=>keys[id]}),signer=createRankCollectorSigner({collectorId:chrome,getSecret:registry.getSecret,ownsSnapshot:c=>c===capture,now:()=>now}),verify=createRankCollectorEnvelopeVerifier({getCollectorSecret:registry.getSecret,now:()=>now});
 const signed=await signer.sign({challenge,capture});assert.equal(signed.ok,true);assert.equal(await verify({challenge,capture,signature:signed.signature}),true);
 assert.equal(await verify({challenge:{...challenge,collectorId:isolated},capture,signature:signed.signature}),false);
 assert.equal((await signer.sign({challenge,capture:structuredClone(capture)})).ok,false,'renderer JSON cannot gain native ownership');
 const wrong=createRankCollectorSigner({collectorId:chrome,getSecret:async()=>keys[isolated],ownsSnapshot:c=>c===capture,now:()=>now}),wrongSig=await wrong.sign({challenge,capture});assert.equal(await verify({challenge,capture,signature:wrongSig.signature}),false);
 assert.equal(await createRankCollectorSourceRegistry({collectorId:chrome,getCollectorSecret:async()=>null}).ready(),false);
});
