// Temporary, read-only diagnostic. These are display names, so duplicates or
// later renames must stop the diagnostic rather than select a different item.
const target=Object.freeze({account:'2647636',campaign:'01. QP1000C',group:'test_01',groupId:'grp-a001-02-000000076231013',product:'리큐엠 10000mAh 잔량표시 고속충전 미니 보조배터리 QP1000C',productId:'nad-a001-02-000000616801563'});
function one(rows,key,value){const matches=rows.filter(row=>row?.[key]===value);if(matches.length!==1)throw Error('target_unavailable');return matches[0]}
export async function readShoppingPilot({client,token,signal,isCurrent}={}){
 if(typeof client?.catalog!=='function'||typeof token!=='string'||!token||!signal||typeof isCurrent!=='function')throw Error('invalid_request');
 const check=()=>{if(signal.aborted||!isCurrent())throw Error('session_changed')};
 const read=async body=>{check();const rows=await client.catalog(token,body,signal);check();if(!Array.isArray(rows))throw Error('invalid_response');return rows};
 const connection=one(await read({action:'connections'}),'accountId',target.account);
 const common={connectionId:connection.id};
 const campaign=one(await read({action:'campaigns',...common}),'name',target.campaign);
 const groups=await read({action:'groups',...common,campaignId:campaign.id});
 const group=one(groups,'name',target.group);if(group.id!==target.groupId)throw Error('target_unavailable');
 const products=await read({action:'products',...common,campaignId:campaign.id,groupId:group.id});
 const product=one(products,'name',target.product);if(product.id!==target.productId)throw Error('target_unavailable');check();
 return {campaignStatus:campaign.status,groupStatus:group.status,groupBid:group.bid,productStatus:product.status,productBid:product.bid,useGroupBid:product.useGroupBid};
}
