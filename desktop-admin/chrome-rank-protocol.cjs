'use strict';
const identity=require('./chrome-rank-identity.cjs');
const {sanitizeShoppingRankSnapshot,shoppingRankFailureReason}=require('./shopping-rank-collector.cjs');
const MAX_FRAME_BYTES=131072;
const exact=(x,k)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const nonce=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x)&&Buffer.from(x,'base64url').length===32&&Buffer.from(x,'base64url').toString('base64url')===x;
const keyword=x=>typeof x==='string'&&x===x.trim().normalize('NFC')&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/.test(x);
const validEndpoint=x=>exact(x,['schemaVersion','pipeName','connectionNonce','extensionId','createdAtMs'])&&x.schemaVersion===1&&typeof x.pipeName==='string'&&/^\\\\\.\\pipe\\kitsnode-chrome-rank-[0-9a-f-]{36}$/.test(x.pipeName)&&uuid(x.pipeName.slice('\\\\.\\pipe\\kitsnode-chrome-rank-'.length))&&nonce(x.connectionNonce)&&x.extensionId===identity.extensionId&&Number.isSafeInteger(x.createdAtMs)&&x.createdAtMs>=0;
const validHello=x=>exact(x,['v','type','extensionId','connectionNonce'])&&x.v===1&&x.type==='hello'&&x.extensionId===identity.extensionId&&nonce(x.connectionNonce);
const validReady=x=>exact(x,['v','type'])&&x.v===1&&x.type==='ready';
const validRequest=x=>exact(x,['v','type','requestId','requestNonce','keyword','device','surface','timeoutMs'])&&x.v===1&&x.type==='observe'&&uuid(x.requestId)&&nonce(x.requestNonce)&&keyword(x.keyword)&&x.device==='PC'&&x.surface==='SHOPPING_SEARCH'&&Number.isSafeInteger(x.timeoutMs)&&x.timeoutMs>=1&&x.timeoutMs<=25000;
const validResponse=(x,request)=>exact(x,['v','type','requestId','requestNonce','keyword','device','surface','result'])&&x.v===1&&x.type==='observation'&&validRequest(request)&&['requestId','requestNonce','keyword','device','surface'].every(k=>x[k]===request[k])&&(shoppingRankFailureReason(x.result)!=='capture_unavailable'||sanitizeShoppingRankSnapshot(x.result,request.keyword,0)!==null);
function encodeFrame(value){const body=Buffer.from(JSON.stringify(value),'utf8');if(!body.length||body.length>MAX_FRAME_BYTES)throw Error('invalid_frame');const head=Buffer.alloc(4);head.writeUInt32LE(body.length);return Buffer.concat([head,body]);}
function createFrameDecoder({onMessage,onError}={}){
 if(typeof onMessage!=='function'||typeof onError!=='function')throw Error('invalid_configuration');let buffer=Buffer.alloc(0),failed=false;
 const fail=()=>{if(failed)return;failed=true;buffer=Buffer.alloc(0);onError();};
 return Object.freeze({push(chunk){if(failed)return;try{if(!Buffer.isBuffer(chunk)&&!(chunk instanceof Uint8Array)||chunk.length>MAX_FRAME_BYTES*2+4)throw Error('invalid_frame');buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=4){const length=buffer.readUInt32LE(0);if(length<1||length>MAX_FRAME_BYTES)throw Error('invalid_frame');if(buffer.length<length+4)break;const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(4,length+4)));buffer=buffer.subarray(length+4);onMessage(value);if(failed)return;}if(buffer.length>MAX_FRAME_BYTES+4)throw Error('invalid_frame');}catch{fail();}},end(){if(buffer.length)fail();},close(){failed=true;buffer=Buffer.alloc(0);}});
}
module.exports={...identity,MAX_FRAME_BYTES,exact,uuid,nonce,keyword,validEndpoint,validHello,validReady,validRequest,validResponse,encodeFrame,createFrameDecoder};
