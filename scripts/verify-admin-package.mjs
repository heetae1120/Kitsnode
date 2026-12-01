import {createRequire} from 'node:module';
import {mkdtemp,rm,realpath,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
const require=createRequire(import.meta.url),root=fileURLToPath(new URL('../',import.meta.url));
const {stage}=require('../desktop-admin/build.cjs');
const desktopRequire=createRequire(new URL('../desktop-admin/package.json',import.meta.url));
const {packager}=desktopRequire('@electron/packager');
const manifest=require('../desktop-admin/package.json');
if(process.platform!=='win32')throw Error('This package smoke check requires Windows.');
if(!process.env.KITS_PLAYWRIGHT_PATH)throw Error('KITS_PLAYWRIGHT_PATH must point to the local Playwright package.');
const temporaryRoot=await realpath(os.tmpdir()),temporary=await mkdtemp(path.join(temporaryRoot,'kitsnode-package-check-'));
const outputRoot=path.join(root,'desktop-admin','dist','verified');await mkdir(outputRoot,{recursive:true});
// Unique output preserves every previously built/running application.
const output=await mkdtemp(path.join(outputRoot,'build-'));let app;
try{
 await stage(path.join(root,'desktop-admin'),temporary);
 const [packagePath]=await packager({dir:temporary,name:'KitsnodeAdmin',platform:'win32',arch:'x64',electronVersion:manifest.devDependencies.electron,out:output,overwrite:false,asar:true,prune:false});
 const playwright=require(process.env.KITS_PLAYWRIGHT_PATH);
 app=await playwright._electron.launch({executablePath:path.join(packagePath,'KitsnodeAdmin.exe'),env:{...process.env,KITS_ADMIN_CONFIG:undefined,ELECTRON_RUN_AS_NODE:undefined}});
 const page=await app.firstWindow();page.setDefaultTimeout(5000);
 await page.getByText('관리자와 광고주 정보가 연결되지 않아 요청사항을 편집할 수 없습니다.').waitFor();
 if(await page.evaluate(()=>typeof window.adminSession)!=='undefined')throw Error('Unconfigured package unexpectedly enabled authentication.');
 await page.getByRole('button',{name:'자동입찰 설정',exact:true}).click();
 await page.getByText('관리자와 광고주 상품 정보가 연결되지 않아 자동입찰 설정을 확인하거나 변경할 수 없습니다.').waitFor();
 await app.close();app=null;
 console.log('PASS: packaged Windows application opened, remained unconnected, switched menus and closed.');
 console.log('Verified application:',path.join(packagePath,'KitsnodeAdmin.exe'));
}finally{
 await app?.close().catch(()=>{});
 const resolved=await realpath(temporary);
 if(path.dirname(resolved)!==temporaryRoot||!path.basename(resolved).startsWith('kitsnode-package-check-'))throw Error('Refusing unexpected staging cleanup path.');
 await rm(resolved,{recursive:true,force:true});
}
