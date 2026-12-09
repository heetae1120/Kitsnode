'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {requestExistingWindow}=require('../existing-window-request.cjs');
test('show-existing only signals the owner; it cannot start an unauthenticated executor',()=>{
 for(const acquired of [true,false]){let releases=0,code;requestExistingWindow({requestSingleInstanceLock:()=>acquired,releaseSingleInstanceLock:()=>releases++,exit:n=>code=n});assert.equal(code,acquired?3:0);assert.equal(releases,acquired?1:0);}
});
