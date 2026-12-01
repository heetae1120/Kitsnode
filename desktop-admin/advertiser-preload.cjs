'use strict';
// Available only when a main-process test explicitly installs the isolated bridge.
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('advertiserRequests',Object.freeze({
 read:scopeId=>ipcRenderer.invoke('advertiser-request:read',{scopeId}),
 save:input=>ipcRenderer.invoke('advertiser-request:save',input),
}));
