import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RankEstimatePopup} from '../src/components/agency/rank-estimate-popup';

test('homepage exposes a safe launcher before browser storage is read',()=>{
 const html=renderToStaticMarkup(createElement(RankEstimatePopup));
 assert.match(html,/<button[^>]*type="button"/);
 assert.match(html,/예상 입찰가 조회/);
 assert.doesNotMatch(html,/자동입찰 시작/);
});
