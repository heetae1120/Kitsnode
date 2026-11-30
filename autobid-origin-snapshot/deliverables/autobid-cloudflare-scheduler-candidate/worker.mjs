// Mock scheduler only: no HTTP handler, no provider credentials, no live write.
const url='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-autobid-cloudflare-mock-candidate';
export async function runMockTick(env,fetcher=fetch){
 const secret=env?.KITS_AUTOBID_CF_MOCK_SECRET;
 if(typeof secret!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(secret))throw Error('mock_scheduler_unavailable');
 let response,signal;
 try{signal=AbortSignal.timeout(30000)}catch{throw Error('mock_signal_setup_error')}
 // Manual redirect handling is supported on this compatibility date. Only
 // HTTP 200 is accepted, so credentials are never forwarded to another URL.
 try{response=await fetcher(url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+secret},body:'{}',redirect:'manual',signal});}catch{throw Error(signal.aborted?'mock_scheduler_timeout':'mock_fetch_transport_error')}
 if(response.status!==200)throw Error(`mock_http_${Number.isInteger(response.status)?response.status:'invalid'}`);
 let text='';try{
  if(!response.body)throw Error();
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0;
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>1024){await reader.cancel();throw Error()}text+=decoder.decode(value,{stream:true})}
  text+=decoder.decode();
 }catch{throw Error('mock_scheduler_failed')}
 let data;try{data=JSON.parse(text)}catch{throw Error('mock_scheduler_failed')}
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||!['recorded','skipped','idle'].includes(data.status))throw Error('mock_scheduler_failed');
 return data.status;
}
export default {async scheduled(_controller,env,ctx){ctx.waitUntil(runMockTick(env));}};
