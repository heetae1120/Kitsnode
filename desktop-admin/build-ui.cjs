'use strict';
const path=require('node:path');
require('esbuild').build({entryPoints:[path.join(__dirname,'renderer','boot.tsx')],bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:path.join(__dirname,'ui','request.bundle.js'),nodePaths:[path.join(__dirname,'node_modules')],plugins:[require('./react-resolve.cjs')],alias:{'@':path.join(__dirname,'..','src')},define:{'process.env.NODE_ENV':'"production"'},logLevel:'info'}).catch(()=>{process.exitCode=1});
