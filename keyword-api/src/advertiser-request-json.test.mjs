import test from 'node:test';import assert from 'node:assert/strict';import {readStrictRequestJson} from './advertiser-request-json.mjs';
const parse=raw=>readStrictRequestJson(new Request('https://review.invalid',{method:'POST',body:raw}));
test('rejects duplicate keys including escaped and nested names',async()=>{
 for(const input of ['{"action":"read","action":"save"}','{"scopeId":"a","scope\\u0049d":"b"}','{"preferences":{"notes":"a","notes":"b"}}','[{"a":1,"a":2}]'])await assert.rejects(parse(input));
});
test('accepts escaped strings and repeated names in different objects',async()=>{
 assert.deepEqual(await parse('{"a":{"k":1},"b":{"k":2},"text":"\\\"} , [ okay"}'),{a:{k:1},b:{k:2},text:'"} , [ okay'});
 assert.deepEqual(await parse('[1,true,null,"x",{},[]]'),[1,true,null,'x',{},[]]);
});
test('rejects invalid, excessive, and deeply nested input',async()=>{
 for(const input of ['{"a":1,}',JSON.stringify('x'.repeat(16385)),'['.repeat(42)+'0'+']'.repeat(42)])await assert.rejects(parse(input));
});
