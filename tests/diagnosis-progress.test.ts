import test from 'node:test';
import assert from 'node:assert/strict';
import {loadProgress,saveProgress,clearProgress,PROGRESS_MAX_AGE_MS,savedTimeLabel} from '../src/lib/diagnosis-progress';

function fakeStorage(){
 const m=new Map<string,string>();
 return {getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v);},removeItem:(k:string)=>{m.delete(k);},map:m};
}
function withWindow(storage:unknown){(globalThis as unknown as {window:unknown}).window={localStorage:storage};}

test('progress: save then load returns the same data, per tool', ()=>{
 const s=fakeStorage();withWindow(s);
 const at=saveProgress('player',{a:1},{step:'성장 목표',name:'테스트'},new Date('2026-12-07T01:00:00Z'));
 assert.equal(at,'2026-12-07T01:00:00.000Z');
 const p=loadProgress<{a:number}>('player',Date.parse('2026-12-08T00:00:00Z'));
 assert.deepEqual(p?.data,{a:1});assert.equal(p?.step,'성장 목표');assert.equal(p?.name,'테스트');
 assert.equal(loadProgress('starter'),null,'tools never share a draft');
});

test('progress: older than 30 days, wrong version or broken JSON is removed', ()=>{
 const s=fakeStorage();withWindow(s);
 saveProgress('starter',{x:1},{step:'',name:''},new Date('2026-01-01T00:00:00Z'));
 assert.equal(loadProgress('starter',Date.parse('2026-01-01T00:00:00Z')+PROGRESS_MAX_AGE_MS+1),null);
 assert.equal(s.map.size,0);
 s.setItem('kitsnode-progress-starter-v1','{broken');assert.equal(loadProgress('starter'),null);assert.equal(s.map.size,0);
 s.setItem('kitsnode-progress-starter-v1',JSON.stringify({version:2,tool:'starter',savedAt:new Date().toISOString(),data:{}}));assert.equal(loadProgress('starter'),null);
});

test('progress: clear removes only that tool, and blocked storage fails softly', ()=>{
 const s=fakeStorage();withWindow(s);
 saveProgress('player',{a:1},{step:'',name:''});saveProgress('starter',{b:1},{step:'',name:''});
 clearProgress('player');
 assert.equal(loadProgress('player'),null);assert.deepEqual(loadProgress<{b:number}>('starter')?.data,{b:1});
 withWindow({getItem:()=>{throw new Error('denied');},setItem:()=>{throw new Error('quota');},removeItem:()=>{throw new Error('denied');}});
 assert.equal(saveProgress('player',{},{step:'',name:''}),null);
 assert.equal(loadProgress('player'),null);
 assert.doesNotThrow(()=>clearProgress('player'));
});

test('progress: saved time label says 오늘 for today', ()=>{
 const now=new Date('2026-12-07T05:00:00');
 assert.match(savedTimeLabel(new Date('2026-12-07T03:05:00').toISOString(),now),/^오늘 /);
 assert.doesNotMatch(savedTimeLabel(new Date('2026-12-01T03:05:00').toISOString(),now),/^오늘 /);
});
