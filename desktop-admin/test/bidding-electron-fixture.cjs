'use strict';
// Test process only: append an esbuild-generated synthetic fixture to the
// existing local script response. Production runtime and network stay unchanged.
const electron=require('electron');const fs=require('node:fs');const {install}=require('../runtime.cjs');
const protocol={registerSchemesAsPrivileged:electron.protocol.registerSchemesAsPrivileged.bind(electron.protocol),handle:(scheme,handler)=>electron.protocol.handle(scheme,async request=>{const response=await handler(request);if(request.url!=='kitsadmin://ui/request.bundle.js'||response.status!==200)return response;const fixture=fs.readFileSync(process.env.KITS_SYNTHETIC_BUNDLE,'utf8');return new Response(`${await response.text()}\n;document.body.insertAdjacentHTML('beforeend','<div id="fixture"></div>');\n${fixture}`,{status:200,headers:response.headers});})};
install({...electron,protocol});
