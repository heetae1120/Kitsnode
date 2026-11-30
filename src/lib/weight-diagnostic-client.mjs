// Read-only diagnostics. Never persist or log the bearer token.
const endpoint='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-weight-diagnostic-candidate/inspect';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
export async function readWeightDiagnostic({token,target,connectionId,campaignId,groupId,productId,signal,fetcher=globalThis.fetch}={}){
 if(typeof token!=='string'||!/^[A-Za-z0-9._-]{1,8192}$/.test(token)||!['qp1000c','qp2000c'].includes(target)||!uuid(connectionId)||!id(campaignId,'cmp')||!id(groupId,'grp')||!id(productId,'nad')||!signal||signal.aborted||typeof fetcher!=='function')throw Error('invalid_request');
 const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'inspect',target,connectionId,campaignId,groupId,productId}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
 if(!response.ok||signal.aborted)throw Error('unavailable');const d=await response.json(),w=d?.weights;
 const weight=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1000,flag=x=>x===null||typeof x==='boolean';
 if(signal.aborted||d?.ok!==true||d.target!==target||d.execution!=='disabled'||!Number.isSafeInteger(d.observedAt)||!Number.isFinite(new Date(d.observedAt).getTime())||!w||!weight(w.pc)||!weight(w.mobile)||!flag(w.contentBidAmountEnabled)||!flag(w.contentBidWeightEnabled)||d.targetCoverageVerified!==false||d.effectiveCapVerified!==false||d.reason!=='targeting_and_media_not_verified')throw Error('invalid_response');
 const nativeAutobidActive=w.nativeAutobidActive??null,contentBidAmount=w.contentBidAmount??null,contentBidWeight=w.contentBidWeight??null;
 if(!flag(nativeAutobidActive)||!(contentBidAmount===null||Number.isSafeInteger(contentBidAmount)&&contentBidAmount>=0)||!(contentBidWeight===null||Number.isSafeInteger(contentBidWeight)&&contentBidWeight>=10&&contentBidWeight<=500))throw Error('invalid_response');
 const c=d.criterionSummary;
 if(c!==undefined&&(!c||typeof c!=='object'||!Number.isSafeInteger(c.count)||c.count<0||c.count>1000||!Number.isSafeInteger(c.activeCount)||c.activeCount<0||c.activeCount>c.count||!(c.activeMaxBidWeight===null||Number.isSafeInteger(c.activeMaxBidWeight)&&c.activeMaxBidWeight>=50&&c.activeMaxBidWeight<=500)||!c.types||typeof c.types!=='object'||Array.isArray(c.types)||Object.keys(c.types).length>676||!Object.entries(c.types).every(([k,v])=>/^[A-Z]{2}$/.test(k)&&Number.isSafeInteger(v)&&v>=0&&v<=1000)))throw Error('invalid_response');
 return {observedAt:d.observedAt,pc:w.pc,mobile:w.mobile,contentBidAmountEnabled:w.contentBidAmountEnabled,contentBidWeightEnabled:w.contentBidWeightEnabled,nativeAutobidActive,contentBidAmount,contentBidWeight,criterionSummary:c===undefined?null:{count:c.count,activeCount:c.activeCount,activeMaxBidWeight:c.activeMaxBidWeight,types:{...c.types}}};
}
