'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('managedConnections',Object.freeze({request:input=>ipcRenderer.invoke('managed-connections:request',input)}));
contextBridge.exposeInMainWorld('adminAccounts',Object.freeze({list:()=>ipcRenderer.invoke('admin-accounts:list')}));
contextBridge.exposeInMainWorld('adminCatalog',Object.freeze({read:input=>ipcRenderer.invoke('admin-catalog:read',input)}));
contextBridge.exposeInMainWorld('productDrafts',Object.freeze({read:input=>ipcRenderer.invoke('product-drafts:read',input),readExact:input=>ipcRenderer.invoke('product-drafts:read',input),save:input=>ipcRenderer.invoke('product-drafts:save',input)}));
contextBridge.exposeInMainWorld('performanceReports',Object.freeze({generate:input=>ipcRenderer.invoke('performance-report:generate',input),save:input=>ipcRenderer.invoke('performance-report:save',input)}));
contextBridge.exposeInMainWorld('executionControls',Object.freeze({startSaved:input=>ipcRenderer.invoke('execution-control:start_saved',input),status:input=>ipcRenderer.invoke('execution-control:status',input),start:input=>ipcRenderer.invoke('execution-control:start',input),stop:input=>ipcRenderer.invoke('execution-control:stop',input)}));
contextBridge.exposeInMainWorld('dailyBudgets',Object.freeze({status:input=>ipcRenderer.invoke('daily-budget:status',input)}));
contextBridge.exposeInMainWorld('adminSession',Object.freeze({
 status:()=>ipcRenderer.invoke('session:status'),
 recovery:()=>ipcRenderer.invoke('session:recovery'),
 login:credentials=>ipcRenderer.invoke('session:login',credentials),
 refresh:()=>ipcRenderer.invoke('session:refresh'),
 logout:()=>ipcRenderer.invoke('session:logout'),
}));

contextBridge.exposeInMainWorld('advertiserRequests',Object.freeze({
 read:scopeId=>ipcRenderer.invoke('advertiser-request:read',{scopeId}),
 save:input=>ipcRenderer.invoke('advertiser-request:save',input),
}));

contextBridge.exposeInMainWorld('rulePreparation',Object.freeze({prepare:input=>ipcRenderer.invoke('rule-preparation:prepare',input),save:input=>ipcRenderer.invoke('rule-preparation:save',input),approve:input=>ipcRenderer.invoke('rule-preparation:approve',input)}));

contextBridge.exposeInMainWorld('executionHost',Object.freeze({status:()=>ipcRenderer.invoke('execution-host:status')}));

contextBridge.exposeInMainWorld('registeredProducts',Object.freeze({list:input=>ipcRenderer.invoke('portfolio:list',input)}));

contextBridge.exposeInMainWorld('advertisingProfiles',Object.freeze({request:input=>ipcRenderer.invoke('advertising-profiles:request',input),snapshot:scope=>ipcRenderer.invoke('advertising-profiles:request',{...scope,action:'snapshot'}),keywords:input=>ipcRenderer.invoke('advertising-profiles:keywords',input)}));

contextBridge.exposeInMainWorld('campaignBudget',Object.freeze({request:input=>ipcRenderer.invoke('campaign-budget:request',input)}));

contextBridge.exposeInMainWorld('operationsSupervisor',Object.freeze({request:input=>ipcRenderer.invoke('operations-supervisor:request',input)}));

contextBridge.exposeInMainWorld('shoppingRank',Object.freeze({observe:input=>ipcRenderer.invoke('shopping-rank:observe',input)}));

contextBridge.exposeInMainWorld('crossExclusions',Object.freeze({request:input=>ipcRenderer.invoke('cross-exclusions:request',input)}));

contextBridge.exposeInMainWorld('profileExecution',Object.freeze({preflight:input=>ipcRenderer.invoke('profile-execution:preflight',input),start:input=>ipcRenderer.invoke('profile-execution:start',input),stop:input=>ipcRenderer.invoke('profile-execution:stop',input)}));

contextBridge.exposeInMainWorld('groupAdvertising',Object.freeze({request:input=>ipcRenderer.invoke('group-advertising:request',input)}));

contextBridge.exposeInMainWorld('exposureObservations',Object.freeze({read:input=>ipcRenderer.invoke('exposure-observation:read',input)}));

contextBridge.exposeInMainWorld('campaignAdvertising',Object.freeze({request:input=>ipcRenderer.invoke('campaign-advertising:request',input)}));

contextBridge.exposeInMainWorld('advertisingSchedule',Object.freeze({status:input=>ipcRenderer.invoke('advertising-schedule:status',input),cancel:input=>ipcRenderer.invoke('advertising-schedule:cancel',input)}));
