// Review-only adapter. Instantiate ONLY inside the trusted mock-only CF alias
// after credentials are configured; the real tick handler still authenticates
// every HTTP request before any observation event can be written.
// No source, version, product, clock or financial amount comes from HTTP.
export function createCloudflareMockSourceClient({enabled=false,delegate}={}) {
 if(enabled!==true)return Object.freeze({async rpc(){return {data:null,error:true}}});
 if(typeof delegate?.rpc!=='function')throw TypeError('invalid_dependency');
 return Object.freeze({async rpc(name,args){
  if(name==='kits_formal_cf_mock_observe')return {data:null,error:true};
  if(name==='kits_formal_mock_observe'){
   if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).sort().join(',')!=='p_count,p_event,p_invocation,p_status')return {data:null,error:true};
   return delegate.rpc('kits_formal_cf_mock_observe',{p_invocation:args.p_invocation,p_event:args.p_event,p_status:args.p_status,p_count:args.p_count});
  }
  if(!['kits_formal_mock_discovery_diagnostic','kits_formal_mock_claim','kits_formal_mock_load','kits_formal_mock_append'].includes(name))return {data:null,error:true};
  return delegate.rpc(name,args);
 }});
}
