import test from 'node:test';
import assert from 'node:assert/strict';
import {clearSurveyHandoff,saveSurveyHandoff,surveyHandoffFields,takeSurveyHandoff} from '../src/lib/quick-survey-handoff';

function tab(search=''){
  const map=new Map<string,string>();
  const sessionStorage={
    getItem:(key:string)=>map.get(key)??null,
    setItem:(key:string,value:string)=>map.set(key,value),
    removeItem:(key:string)=>map.delete(key),
  };
  (globalThis as unknown as {window:unknown}).window={sessionStorage,location:{search}};
  return map;
}

test('previewing the choice never saves information and skips empty transfers',()=>{
  const map=tab();
  assert.equal(surveyHandoffFields('starter',' ',null),null);
  assert.equal(surveyHandoffFields('player','',49000),null);
  assert.deepEqual(surveyHandoffFields('player',' 가습기 ',49000),{item:'가습기'});
  assert.deepEqual(surveyHandoffFields('starter','가습기',49000),{item:'가습기',price:49000});
  assert.deepEqual(surveyHandoffFields('starter','',49000),{item:'',price:49000});
  assert.equal(map.size,0);
});

test('declining or cancelling removes stale handoffs and keeps other pending data intact',()=>{
  const map=tab();
  map.set('starter-transfer','saved transfer');
  assert.equal(saveSurveyHandoff('starter','가습기',49000),true);
  clearSurveyHandoff();
  assert.equal(takeSurveyHandoff('starter'),null);
  assert.equal(map.get('starter-transfer'),'saved transfer');
  assert.equal(map.size,1);
});

test('fresh diagnoses get only editable fields, once and for the chosen mode',()=>{
  const map=tab();
  saveSurveyHandoff('starter','  가습기 ',49000);
  assert.deepEqual(takeSurveyHandoff('starter'),{item:'가습기',price:49000});
  assert.equal(takeSurveyHandoff('starter'),null);
  saveSurveyHandoff('starter','가습기',null);
  assert.deepEqual(takeSurveyHandoff('starter'),{item:'가습기'});
  saveSurveyHandoff('player','텀블러',29000);
  assert.equal([...map.values()][0].includes('price'),false);
  assert.deepEqual(takeSurveyHandoff('player'),{item:'텀블러'});
  saveSurveyHandoff('starter','가습기',49000);
  assert.equal(takeSurveyHandoff('player'),null);
  assert.equal(takeSurveyHandoff('starter'),null);
});

test('untrusted or stale handoffs do not propagate URLs, invalid amounts or expired fields',()=>{
  const map=tab();
  saveSurveyHandoff('starter','https://example.com/shop',49000);
  assert.equal(map.size,0);
  saveSurveyHandoff('starter','가습기',-100);
  assert.deepEqual(takeSurveyHandoff('starter'),{item:'가습기'});
  saveSurveyHandoff('starter','가습기',49000);
  const [key]=map.keys();
  for(const raw of ['{',JSON.stringify({mode:'starter',at:Date.now()-600000,item:'가습기'}),JSON.stringify({mode:'starter',at:Date.now(),item:'example.com'})]){
    map.set(key,raw);
    assert.equal(takeSurveyHandoff('starter'),null);
    assert.equal(map.size,0);
  }
});

test('the editor, previews and blocked storage never pass survey data',()=>{
  for(const key of ['kits_editor','kits_preview','kits_preview_session','kits_live_editor']){
    const map=tab('?'+key+'=1');
    saveSurveyHandoff('player','가습기',null);
    assert.equal(map.size,0);
    assert.equal(takeSurveyHandoff('player'),null);
  }
  tab();
  Object.defineProperty(window,'sessionStorage',{get(){throw new Error('disabled');}});
  assert.equal(saveSurveyHandoff('starter','가습기',49000),false);
  clearSurveyHandoff();
  assert.equal(takeSurveyHandoff('starter'),null);
});
