import {readFile} from 'node:fs/promises';
import {createLoopbackAdminHealthProbe} from '../keyword-api/src/autobid-supervisor-health.mjs';
try{
 const config=JSON.parse(await readFile(process.env.KITS_AUTOSTART_CLIENT,'utf8'));
 const probe=createLoopbackAdminHealthProbe({origin:config.serverOrigin,certificatePath:config.serverCertificatePath,certificateSha256:config.serverCertificateSha256,timeoutMs:2000});
 const result=await probe({signal:AbortSignal.timeout(3000)});console.log(JSON.stringify({status:result.status==='absent'?'absent':'healthy'}));
}catch{console.log(JSON.stringify({status:'unavailable'}));process.exitCode=1;}
