'use strict';
// Dev-only localhost fixture. This file is outside the desktop package allowlist.
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {renderAutobidPerformanceReportHtml}=require('../report-html.cjs');
const watermark='가상 데이터 전용 · 실제 유니킴 실적이 아닙니다 · API·DB·실제 입찰 변경 없음';
const hash=text=>createHash('sha256').update(text).digest('hex');
async function createReportDemoServer({port=49157,bundle}={}){
 if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid_demo_port');
 const fixtures=await import(pathToFileURL(path.join(__dirname,'report-fixtures.mjs')).href);
 if(bundle===undefined){const esbuild=require('esbuild');const result=await esbuild.build({entryPoints:[path.join(__dirname,'report-demo.tsx')],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(__dirname,'..','node_modules')],plugins:[require('../react-resolve.cjs')],define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'});bundle=result.outputFiles[0].text;}
 const style=(await fs.readFile(path.join(__dirname,'..','ui','style.css'),'utf8'))+'\n'+await fs.readFile(path.join(__dirname,'report-demo.css'),'utf8');
 const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KITSNODE 가상 데이터 테스트</title><link rel="stylesheet" href="/style.css"><script src="/demo.js" defer></script></head><body><div id="demo-root"></div><noscript>가상 데이터 전용 테스트이며 JavaScript가 필요합니다.</noscript></body></html>';
 let origin;
 const server=http.createServer(async(req,res)=>{
  const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-frame-options':'DENY','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"};
  const reply=(status,body,type='text/plain;charset=utf-8',extra={})=>{res.writeHead(status,{...headers,'content-type':type,...extra});res.end(body);};
  try{
   if(req.headers.host!==new URL(origin).host)return reply(403,'localhost only');
   if(req.method!=='GET')return reply(405,'GET only',undefined,{allow:'GET'});
   if((req.url??'').length>14000)return reply(414,'input too large');
   const url=new URL(req.url,origin);
   if(url.origin!==origin)return reply(403,'localhost only');
   if(url.pathname==='/report.html'){
    const keys=['scenario','csv','hourlyScenario','hourlyCsv','since','until','reportId'];if([...url.searchParams.keys()].length!==keys.length||!keys.every(key=>url.searchParams.getAll(key).length===1))return reply(400,'invalid synthetic report');
    const preview=await fixtures.makeSyntheticPreview({...Object.fromEntries(url.searchParams),hash});if(preview.reportId!==url.searchParams.get('reportId'))return reply(400,'stale synthetic report');
    const rendered=renderAutobidPerformanceReportHtml(preview.report),banner=`<aside style="padding:16px;background:#fff0b3;border:3px solid #ad7800;font-weight:bold" role="note">${watermark}<p>보고서 안의 공급자 표기는 실제 화면 양식을 재사용한 것이며 모든 수치는 로컬 합성값입니다.</p></aside>`;
    return reply(200,rendered.replace(/<body([^>]*)>/,'<body$1>'+banner).replace('<title>','<title>가상 데이터 · '),'text/html;charset=utf-8',{'content-disposition':'attachment; filename="KITSNODE-synthetic-report.html"','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'"});
   }
   if(url.search)return reply(404,'not found');
   if(url.pathname==='/')return reply(200,html,'text/html;charset=utf-8');
   if(url.pathname==='/demo.js')return reply(200,bundle,'text/javascript;charset=utf-8');
   if(url.pathname==='/style.css')return reply(200,style,'text/css;charset=utf-8');
   return reply(404,'not found');
  }catch{return reply(400,'가상 데이터의 기간과 CSV를 확인해 주세요.');}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 origin=`http://127.0.0.1:${server.address().port}`;
 return {server,origin,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
if(require.main===module){const args=process.argv.slice(2);if(args.length!==0&&(args.length!==2||args[0]!=='--port'||!/^\d{1,5}$/.test(args[1]))){console.error('Usage: node desktop-admin/dev/report-demo.cjs [--port 49157]');process.exitCode=1;}else createReportDemoServer({port:args.length?Number(args[1]):49157}).then(({origin})=>console.log(`가상 데이터 전용 · ${origin} · 종료: Ctrl+C`)).catch(()=>{console.error('로컬 가상 데이터 화면을 열지 못했습니다. 사용 중인 포트 또는 개발 의존성을 확인해 주세요.');process.exitCode=1;});}
module.exports={createReportDemoServer,watermark};
