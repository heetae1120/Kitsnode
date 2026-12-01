/** Explicit background maintenance for already deidentified expired records.
 * The database decides expiry. No caller-supplied date or live-account lookup.
 * Purge and its count-only audit commit together; failure stops this host. */
export function createAutobidRetentionMaintenance({enabled=false,pool,intervalMs=86400000,setTimer=setTimeout,clearTimer=clearTimeout}={}) {
 if(enabled!==true)return Object.freeze({start:()=>false,stop:async()=>{},status:()=> 'disabled'});
 if(typeof pool?.connect!=='function'||typeof setTimer!=='function'||typeof clearTimer!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<60000||intervalMs>86400000)throw TypeError('invalid_configuration');
 let state='stopped',timer=null,inflight=null,epoch=0;
 const arm=(ticket,delay=intervalMs)=>{try{timer=setTimer(()=>{timer=null;if(state!=='running'||ticket!==epoch)return;inflight=tick(ticket).finally(()=>{inflight=null;});},delay);}catch{state='attention';}};
 async function tick(ticket){
  let client,begun=false,removed=0;
  try{
   client=await pool.connect();await client.query('BEGIN');begun=true;
   await client.query("SET LOCAL lock_timeout='2s'");await client.query("SET LOCAL statement_timeout='30s'");
   const result=(await client.query('SELECT kitsnode_autobid_admin.purge_expired_retention() AS removed')).rows[0]?.removed;
   if(!Number.isSafeInteger(result)||result<0)throw Error('invalid_purge_result');
   removed=result;
   await client.query('INSERT INTO kitsnode_autobid_execution.observations(event) VALUES($1::jsonb)',[JSON.stringify({event:'retention_purge',removed:result})]);
   await client.query('COMMIT');begun=false;
  }catch{if(begun)await client?.query('ROLLBACK').catch(()=>{});if(ticket===epoch)state='attention';}
  finally{client?.release();}
  if(state==='running'&&ticket===epoch)arm(ticket,removed>=1000?60000:intervalMs);
 }
 return Object.freeze({
  start(){if(state!=='stopped'||inflight)return false;state='running';arm(++epoch);return state==='running';},
  async stop(){++epoch;if(timer!==null){clearTimer(timer);timer=null;}state='stopped';if(inflight)await inflight;},
  status:()=>state,
 });
}
