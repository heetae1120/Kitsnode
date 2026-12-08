'use strict';
const path=require('node:path');
require('node:fs').copyFileSync(path.join(__dirname,'..','keyword-api','src','autobid-rank-collector-auth.mjs'),path.join(__dirname,'rank-collector-auth.mjs'));
require('node:fs').copyFileSync(path.join(__dirname,'..','browser-extension','shopping-capture','ad-rank-page.mjs'),path.join(__dirname,'shopping-rank-page.mjs'));
require('node:fs').copyFileSync(path.join(__dirname,'..','keyword-api','src','autobid-shopping-rank-observation.mjs'),path.join(__dirname,'shopping-rank-observation.mjs'));
require('node:fs').copyFileSync(path.join(__dirname,'..','src','components','agency','autobid-product-settings-panel.css'),path.join(__dirname,'ui','autobid-product-settings-panel.css'));
require('esbuild').build({entryPoints:[path.join(__dirname,'renderer','boot.tsx')],bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:path.join(__dirname,'ui','request.bundle.js'),nodePaths:[path.join(__dirname,'node_modules')],plugins:[require('./react-resolve.cjs')],alias:{'@':path.join(__dirname,'..','src')},define:{'process.env.NODE_ENV':'"production"'},logLevel:'info'}).catch(()=>{process.exitCode=1});
