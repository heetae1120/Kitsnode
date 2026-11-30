import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AutobidAdminConsoleCandidate,MockControlButtons,MockLatestResult,MockHealthSummary} from '../src/components/store/autobid-admin-console-candidate';

test('admin mock console remains hidden until explicitly enabled',()=>{
 const previous=process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED;
 try{delete process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED;assert.equal(renderToStaticMarkup(<AutobidAdminConsoleCandidate/>),'');
  process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED='true';const html=renderToStaticMarkup(<AutobidAdminConsoleCandidate/>);
  assert.match(html,/모의 운영/);assert.match(html,/실제 입찰가를 변경하지/);assert.match(html,/먼저 관리자 상태를 확인/);assert.doesNotMatch(html,/시간표 불러오기/);assert.match(html,/상태 확인/);
 }finally{if(previous===undefined)delete process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED;else process.env.NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED=previous}
});

test('mock results display the recent value or a clear blocked outcome',()=>{
 assert.match(renderToStaticMarkup(<MockLatestResult latest={null}/>),/아직 기록된 모의 판단이 없습니다/);
 const html=renderToStaticMarkup(<MockLatestResult latest={{tickMs:1800000000000,currentBid:600,proposedBid:null,blockers:['source_unavailable']}}/>);
 assert.match(html,/현재 입찰가: 600원/);assert.match(html,/모의 제안가: 없음/);assert.match(html,/광고 정보를 확인하지 못했습니다/);
});

test('mock controls allow only the next valid action after a verified status',()=>{
 const render=(control:'enabled'|'stopped',busy=false)=>renderToStaticMarkup(<MockControlButtons control={control} busy={busy} onChange={()=>{}}/>);
 const buttons=(html:string)=>Array.from(html.matchAll(/<button\b([^>]*)>([^<]+)<\/button>/g),m=>({attributes:m[1],label:m[2]}));
 for(const [state,disabled] of [['stopped','모의 작업 전체 중지'],['enabled','모의 작업 재개']] as const){
  const found=buttons(render(state));assert.equal(found.length,2);
  assert.match(found.find(x=>x.label===disabled)!.attributes,/disabled/);
  assert.doesNotMatch(found.find(x=>x.label!==disabled)!.attributes,/disabled/);
 }
 assert.ok(buttons(render('stopped',true)).every(x=>/disabled/.test(x.attributes)));
});

test('a recent manual run is not presented as proof of 24-hour scheduling',()=>{
 const html=renderToStaticMarkup(<MockHealthSummary control="enabled" status="healthy"/>);
 assert.match(html,/최근 실행 기록: 확인됨/);assert.match(html,/수동 실행이 포함될 수 있으며/);assert.match(html,/24시간 자동 실행 여부는 별도 확인/);assert.doesNotMatch(html,/실행 상태: 정상/);
});
