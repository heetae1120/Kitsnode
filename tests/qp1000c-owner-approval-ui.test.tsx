import test from 'node:test';import assert from 'node:assert/strict';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {Qp1000cOwnerApprovalCandidate} from '../src/components/store/qp1000c-owner-approval-candidate';
import {createHash} from 'node:crypto';import {QP_APPROVAL_POLICY_TEXT,QP_APPROVAL_POLICY_DIGEST} from '../src/lib/qp1000c-approval-policy.mjs';
test('displayed approval text has the exact submitted digest',()=>assert.equal(createHash('sha256').update(QP_APPROVAL_POLICY_TEXT,'utf8').digest('hex'),QP_APPROVAL_POLICY_DIGEST));
test('owner approval candidate is hidden by default and explains precise scope when enabled',()=>{
 const previous=process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED;
 try{
  delete process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED;assert.equal(renderToStaticMarkup(<Qp1000cOwnerApprovalCandidate/>),'');
  process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED='true';const html=renderToStaticMarkup(<Qp1000cOwnerApprovalCandidate/>);
  for(const expected of ['600원','610원','5분','철회','자동입찰 시작'])assert.ok(html.includes(expected),expected);
  assert.equal(html.includes('시험 승인</button>'),false); // No client session on SSR.
 }finally{if(previous===undefined)delete process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED;else process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED=previous}
});
