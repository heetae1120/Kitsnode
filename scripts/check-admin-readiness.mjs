import path from 'node:path';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';
import {inspectAdminInventory,sanitizeAdminInventory} from '../keyword-api/src/autobid-admin-inventory.mjs';

const checkIds=['database_read_only','schema_contract','server_role_isolated','server_privileges','administrator_active','execution_disabled'];
const probeFailureCodes=['invalid_configuration','database_authentication_failed','database_dns_failed','database_connection_failed','database_tls_failed','readiness_check_failed'];
const failed=code=>({ready:false,checks:[],code});
const failureCode=error=>{
  if(['28P01','28000'].includes(error?.code))return 'database_authentication_failed';
  if(['ENOTFOUND','EAI_AGAIN'].includes(error?.code))return 'database_dns_failed';
  if(['ECONNREFUSED','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH'].includes(error?.code))return 'database_connection_failed';
  if(['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID'].includes(error?.code))return 'database_tls_failed';
  return 'readiness_check_failed';
};
/** Explicit read-only DB inspection. Importing this file performs no I/O.
 * No Auth client calls, provider requests, listener, migration or worker. */
export async function checkAdminReadiness({env=process.env,createPool=options=>new pg.Pool(options),inspect,inventoryInspect=inspectAdminInventory}={}) {
  if(env.KITS_ADMIN_READINESS_ENABLED!=='read_only')return failed('readiness_disabled');
  let pool,report;
  try {
    const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});
    // The shared builder validates the optional local CA and prevents URL SSL
    // parameters from overriding chain and hostname verification.
    pool=createPool({...createAdminDatabasePoolConfig(config,{readOnly:true}),idleTimeoutMillis:1000});
    const probe=inspect??(await import('../keyword-api/src/autobid-admin-readiness.mjs')).inspectAdminReadiness;
    const result=await probe({pool,trustedAdminActorId:config.trustedAdminActorId,...(config.runtimeOperationId?{runtimeOperationId:config.runtimeOperationId}:{})});
    const checks=checkIds.map(id=>({id,ok:result?.checks?.find(check=>check?.id===id)?.ok===true}));
    report={ready:result?.ready===true&&checks.every(check=>check.ok),checks};
    if(!report.ready)report.code=probeFailureCodes.includes(result?.code)?result.code:'readiness_not_ready';
    if(env.KITS_ADMIN_READINESS_INVENTORY==='metadata')report.inventory=sanitizeAdminInventory(await inventoryInspect({pool}));
  }catch(error) {report=failed(failureCode(error));}
  finally {if(pool){try{await pool.end();}catch{report=failed('readiness_check_failed');}}}
  return report;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const report=await checkAdminReadiness();
  console.log(JSON.stringify(report));
  process.exitCode=report.ready?0:1;
}
