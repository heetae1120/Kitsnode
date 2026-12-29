import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./autobid-admin-postgres-store.mjs',import.meta.url),'utf8');
const start=source.lastIndexOf('listCollectionTargets(');
const end=source.indexOf('listConnections(',start);
const region=source.slice(start,end);
test('read targets independent of bid drafts',()=>{assert.ok(start>0);assert.ok(end>start);assert.equal(region.includes('product_drafts'),false);assert.equal(region.split('product_targets').length,3);});
test('retain account scope and read checks',()=>{for(const term of ['read_allowed','delegation_expires_at','lifecycle_blocked','subject_health','connection_generation','delegation_generation','FOR SHARE OF t','fingerprintPerformanceBinding','t.active'])assert.ok(region.includes(term),term);});
