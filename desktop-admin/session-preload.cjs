'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('adminAccounts',Object.freeze({list:()=>ipcRenderer.invoke('admin-accounts:list')}));
contextBridge.exposeInMainWorld('adminCatalog',Object.freeze({read:input=>ipcRenderer.invoke('admin-catalog:read',input)}));
contextBridge.exposeInMainWorld('productDrafts',Object.freeze({read:input=>ipcRenderer.invoke('product-drafts:read',input),save:input=>ipcRenderer.invoke('product-drafts:save',input)}));
contextBridge.exposeInMainWorld('performanceReports',Object.freeze({generate:input=>ipcRenderer.invoke('performance-report:generate',input),save:input=>ipcRenderer.invoke('performance-report:save',input)}));
contextBridge.exposeInMainWorld('dailyBudgets',Object.freeze({status:input=>ipcRenderer.invoke('daily-budget:status',input)}));
contextBridge.exposeInMainWorld('adminSession',Object.freeze({
 status:()=>ipcRenderer.invoke('session:status'),
 login:credentials=>ipcRenderer.invoke('session:login',credentials),
 refresh:()=>ipcRenderer.invoke('session:refresh'),
 logout:()=>ipcRenderer.invoke('session:logout'),
}));

contextBridge.exposeInMainWorld('advertiserRequests',Object.freeze({
 read:scopeId=>ipcRenderer.invoke('advertiser-request:read',{scopeId}),
 save:input=>ipcRenderer.invoke('advertiser-request:save',input),
}));
