// Read-only diagnostic. The existing member-authenticated catalog and estimate
// services recheck account ownership and never expose provider credentials.
const target=Object.freeze({campaign:'01. QP1000C',group:'test_01',product:'리큐엠 10000mAh 잔량표시 고속충전 미니 보조배터리 QP1000C'});
const unique=(items,key,value)=>{if(!Array.isArray(items))throw Error('unavailable');const found=items.filter(row=>row?.[key]===value);if(found.length!==1)throw Error('unavailable');return found[0]};
export async function readUnikimRankDiagnostic({client,token,signal,isCurrent,pcPosition,mobilePosition}={}){
 if(typeof client?.catalog!=='function'||typeof client?.rankEstimate!=='function'||typeof token!=='string'||!token||!signal||typeof isCurrent!=='function'||![pcPosition,mobilePosition].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=4))throw Error('invalid_input');
 const check=()=>{if(signal.aborted||!isCurrent())throw Error('session_changed')};
 const read=async body=>{check();const result=await client.catalog(token,body,signal);check();return result};
 const connections=await read({action:'connections'});if(!Array.isArray(connections)||connections.length!==1)throw Error('unavailable');const connection=connections[0];
 if(typeof connection?.id!=='string')throw Error('unavailable');
 const common={connectionId:connection.id},campaign=unique(await read({action:'campaigns',...common}),'name',target.campaign);
 const group=unique(await read({action:'groups',...common,campaignId:campaign.id}),'name',target.group);if(!/^grp-[A-Za-z0-9-]+$/.test(group.id||''))throw Error('unavailable');
 const product=unique(await read({action:'products',...common,campaignId:campaign.id,groupId:group.id}),'name',target.product);if(!/^nad-[A-Za-z0-9-]+$/.test(product.id||''))throw Error('unavailable');
 check();const result=await client.rankEstimate(token,{...common,kind:'product',campaignId:campaign.id,groupId:group.id,targetId:product.id,pcPosition,mobilePosition,maxBid:100000},signal);check();
 return result;
}
