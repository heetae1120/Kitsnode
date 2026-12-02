import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {verifyWindowsRelease} from './windows-release-manifest.mjs';

const require=createRequire(import.meta.url);
// A release must load its server using its own runtime and dependency tree.
// No configuration, inherited credentials or automatic login is supplied.
function cleanEnvironment(){
 const result={};
 for(const name of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','COMSPEC'])if(process.env[name])result[name]=process.env[name];
 return result;
}
async function disabledServer(node,entry,cwd){
 return new Promise((resolve,reject)=>{
  const child=spawn(node,[entry],{cwd,env:cleanEnvironment(),shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',overflow=false;
  const timer=setTimeout(()=>{child.kill();reject(Error('release_server_timeout'));},20000);
  child.stdout.on('data',data=>{if(output.length<8192)output+=data;else overflow=true;});
  child.stderr.on('data',()=>{});
  child.once('error',()=>{clearTimeout(timer);reject(Error('release_server_launch_failed'));});
  child.once('close',code=>{clearTimeout(timer);if(code===0&&!overflow&&output.includes('관리자 서버는 비활성 상태입니다.'))resolve();else reject(Error('release_server_disabled_check_failed'));});
 });
}
export async function verifyWindowsReleaseSmoke({releaseRoot,expectedSha256,playwrightPath=process.env.KITS_PLAYWRIGHT_PATH}={}){
 if(process.platform!=='win32'||!playwrightPath||!/^[a-f0-9]{64}$/.test(expectedSha256??''))throw Error('invalid_release_smoke_configuration');
 const manifest=await verifyWindowsRelease(releaseRoot,{expectedSha256});
 const inside=relative=>path.join(releaseRoot,...relative.split('/'));
 await disabledServer(inside(manifest.launchPaths.node),inside(manifest.launchPaths.server),inside('app'));
 const playwright=require(playwrightPath);let app;
 try{
  app=await playwright._electron.launch({executablePath:inside(manifest.launchPaths.desktop),env:cleanEnvironment()});
  const page=await app.firstWindow();page.setDefaultTimeout(10000);
  await page.getByText('관리자와 광고주 정보가 연결되지 않아 요청사항을 편집할 수 없습니다.').waitFor();
  if(await page.evaluate(()=>typeof window.adminSession)!=='undefined')throw Error('release_authentication_unexpected');
  await page.getByRole('button',{name:'자동입찰 설정',exact:true}).click();
  await page.getByText('관리자와 광고주 상품 정보가 연결되지 않아 자동입찰 설정을 확인하거나 변경할 수 없습니다.').waitFor();
  await app.close();app=null;
 }finally{await app?.close().catch(()=>{});}
 // Recheck the artifact after execution: the shipped files stay immutable.
 await verifyWindowsRelease(releaseRoot,{expectedSha256});
 return {ok:true,phase:'verified_unconfigured_release',aggregateSha256:expectedSha256,fileCount:manifest.files.length,server:'disabled',desktop:'unconfigured'};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==4)throw Error('invalid_arguments');
  console.log(JSON.stringify(await verifyWindowsReleaseSmoke({releaseRoot:path.resolve(process.argv[2]),expectedSha256:process.argv[3]})));
 }catch{console.log(JSON.stringify({ok:false,code:'release_smoke_failed'}));process.exitCode=1;}
}
