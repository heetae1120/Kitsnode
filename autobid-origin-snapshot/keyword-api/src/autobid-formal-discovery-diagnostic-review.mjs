// Adapter for the existing cron contract. Only a DB-classified stopped or
// outside-window state becomes idle; unknown/unavailable is blocked. The
// diagnostic is advisory: claim/load/append independently check all state.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
export function createFormalDiagnosticService({enabled=false,serviceClient,onDiagnostic}={}){
 if(enabled!==true)return Object.freeze({rpc:async()=>({data:null,error:'disabled'})});
 if(typeof serviceClient?.rpc!=='function'||typeof onDiagnostic!=='function')throw TypeError('invalid_configuration');
 return Object.freeze({async rpc(name,args){
  if(name!=='kits_formal_mock_discover')return serviceClient.rpc(name,args);
  if(!uuid(args?.p_scope)||Object.keys(args).length!==1)throw Error('unavailable');
  const {data,error}=await serviceClient.rpc('kits_formal_mock_discovery_diagnostic',{p_scope:args.p_scope});
  if(error||!data||!['ready','stopped','outside_window','blocked'].includes(data.state))throw Error('unavailable');
  if(data.state==='ready'&&(!Number.isSafeInteger(data.revision)||data.revision<0))throw Error('unavailable');
  if(data.state!=='ready'&&Object.keys(data).length!==1)throw Error('unavailable');
  if(data.state==='ready'&&Object.keys(data).sort().join(',')!=='revision,state')throw Error('unavailable');
  // Callback receives only a fixed state code; it must not grant authority.
  await onDiagnostic(data.state);
  if(data.state==='blocked')throw Error('unavailable');
  return {data:data.state==='ready'?[{ruleId:args.p_scope,ruleVersion:data.revision}]:[]};
 }});
}
