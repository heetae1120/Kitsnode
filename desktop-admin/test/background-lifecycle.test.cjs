'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {installBackgroundLifecycle}=require('../background-lifecycle.cjs');
function fixture(){
 const app=new EventEmitter(),win=new EventEmitter();let quits=0,shown=0,hidden=0,destroyed=0,answer=0,resolve,menu;
 app.quit=()=>quits++;win.isDestroyed=()=>false;win.show=()=>shown++;win.hide=()=>hidden++;win.focus=()=>{};
 class Tray extends EventEmitter{setToolTip(x){assert.match(x,/백그라운드/);}setContextMenu(x){menu=x;}destroy(){destroyed++;}}
 const control=installBackgroundLifecycle({app,win,Tray,Menu:{buildFromTemplate:x=>x},nativeImage:{createFromBuffer:b=>{assert.equal(b.subarray(1,4).toString(),'PNG');return {isEmpty:()=>false};}},dialog:{showMessageBox:()=>new Promise(r=>{resolve=()=>r({response:answer});})}});
 return {app,win,control,get menu(){return menu;},answer:n=>answer=n,finish:()=>resolve(),stats:()=>({quits,shown,hidden,destroyed})};
}
test('close hides the existing window; second instance and tray reopen it without a second executor',()=>{
 const f=fixture();let prevented=0;f.win.emit('close',{preventDefault:()=>prevented++});assert.equal(prevented,1);assert.equal(f.stats().hidden,1);assert.equal(f.stats().quits,0);f.app.emit('second-instance');f.menu[0].click();assert.equal(f.stats().shown,2);f.control.dispose();assert.equal(f.stats().destroyed,1);assert.equal(f.win.listenerCount('close'),0);assert.equal(f.app.listenerCount('second-instance'),0);
});
test('full quit is cancelled by default and repeated requests cannot open concurrent confirmations',async()=>{
 const f=fixture();let prevented=0;assert.equal(f.control.interceptQuit({preventDefault:()=>prevented++}),true);f.control.interceptQuit({preventDefault:()=>prevented++});assert.equal(f.stats().shown,1);f.finish();await new Promise(setImmediate);assert.equal(f.stats().quits,0);f.answer(1);f.menu[2].click();f.finish();await new Promise(setImmediate);assert.equal(f.stats().quits,1);assert.equal(f.control.interceptQuit({preventDefault(){throw Error('must allow approved quit');}}),false);let blocked=false;f.win.emit('close',{preventDefault:()=>blocked=true});assert.equal(blocked,false);f.control.dispose();
});
test('Windows session end is allowed and a missing tray cannot silently hide the only window',()=>{
 const f=fixture();f.win.emit('query-session-end');assert.equal(f.control.interceptQuit({preventDefault(){throw Error('OS shutdown must proceed');}}),false);f.control.dispose();assert.throws(()=>installBackgroundLifecycle({}),/background_unavailable/);
});
