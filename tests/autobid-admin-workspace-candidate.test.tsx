import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AutobidAdminWorkspaceCandidate} from '../src/components/agency/autobid-admin-workspace-candidate';

test('workspace stays hidden by default and does not imply live functionality', () => {
  assert.equal(renderToStaticMarkup(<AutobidAdminWorkspaceCandidate/>), '');
  const html = renderToStaticMarkup(<AutobidAdminWorkspaceCandidate enabled/>);
  assert.match(html, /화면 구성 검토용/);
  assert.match(html, /조회, 입찰 변경과 보고서 생성은 연결되어 있지 않습니다/);
  assert.match(html, /광고주를 선택하세요/);
  assert.equal((html.match(/disabled=""/g) || []).length, 4);
});

test('only supplied accounts appear and empty or duplicate entries are excluded', () => {
  const html = renderToStaticMarkup(<AutobidAdminWorkspaceCandidate enabled advertisers={[
    {id:'one', name:'광고주 가', account:'광고계정 가'},
    {id:'one', name:'중복', account:'중복 계정'},
    {id:'two', name:'', account:'빈 이름'},
  ]}/>);
  assert.match(html, /광고주 가 · 광고계정 가/);
  assert.doesNotMatch(html, /중복 계정|빈 이름/);
  assert.doesNotMatch(html, /실제 광고비|\d+%/);
});
