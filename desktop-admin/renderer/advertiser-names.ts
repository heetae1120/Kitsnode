import {useEffect,useState} from 'react';

type Identity={actorId:string;sessionId:string};
type Account={scopeId:string;name:string;adAccountId?:string;customerId?:string};
type Name={adAccountId:string;customerId:string;name:string};
type Api={request:(input:unknown)=>Promise<unknown>};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const valid=(x:unknown):x is Name=>object(x)&&typeof x.adAccountId==='string'&&/^\d{1,20}$/.test(x.adAccountId)&&typeof x.customerId==='string'&&/^\d{1,20}$/.test(x.customerId)&&typeof x.name==='string'&&!!x.name.trim()&&x.name.length<=100&&!/[\u0000-\u001f\u007f]/.test(x.name);
const key=(actorId:string)=>'kitsnode:advertiser-names:'+actorId;
function cached(actorId:string):Name[]{try{const x:unknown=JSON.parse(localStorage.getItem(key(actorId))||'null');return Array.isArray(x)&&x.length<=100&&x.every(valid)?x:[];}catch{return [];}}

/** Names are presentation only. Match both full provider IDs within the current actor. */
export function useAdvertiserNames(identity:Identity|null,accounts:Account[]|null|undefined,api?:Api):Account[]{
 const [resolved,setResolved]=useState<{actorId:string;sessionId:string;items:Name[]}|null>(null);
 const actorId=identity?.actorId,sessionId=identity?.sessionId;
 const mapping=(accounts??[]).map(a=>[a.scopeId,a.adAccountId,a.customerId].join(':')).sort().join('|');
 useEffect(()=>{
  if(!actorId||!sessionId||!accounts?.length)return;
  let active=true;
  setResolved({actorId,sessionId,items:cached(actorId)});
  if(api)void api.request({action:'discover'}).then(value=>{
   if(!active||!object(value)||value.status!=='ready'||value.ok!==true||value.actorId!==actorId||value.sessionId!==sessionId||!Array.isArray(value.items)||value.items.length>100||!value.items.every(valid))return;
   const items:Name[]=value.items.map(x=>({adAccountId:x.adAccountId,customerId:x.customerId,name:x.name}));
   setResolved({actorId,sessionId,items});
   try{localStorage.setItem(key(actorId),JSON.stringify(items));}catch{}
  }).catch(()=>{});
  return()=>{active=false;};
 },[actorId,sessionId,mapping,api]);
 const names=resolved&&resolved.actorId===actorId&&resolved.sessionId===sessionId?resolved.items:[];
 return (accounts??[]).map(a=>{const name=names.find(x=>x.adAccountId===a.adAccountId&&x.customerId===a.customerId)?.name;return name?{...a,name}:a;});
}
