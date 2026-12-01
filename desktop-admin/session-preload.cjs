'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('adminSession',Object.freeze({
 status:()=>ipcRenderer.invoke('session:status'),
 login:()=>ipcRenderer.invoke('session:login'),
 refresh:()=>ipcRenderer.invoke('session:refresh'),
 logout:()=>ipcRenderer.invoke('session:logout'),
}));

contextBridge.exposeInMainWorld('advertiserRequests',Object.freeze({
 read:scopeId=>ipcRenderer.invoke('advertiser-request:read',{scopeId}),
 save:input=>ipcRenderer.invoke('advertiser-request:save',input),
}));
