import type {ReservationProduct} from './batch-reservation';

type Scope={connectionId:string;actorId:string;sessionId:string};
type Listing={id:string;name:string;type:string|null};
export type WeeklyCatalog={read:(input:{action:string;connectionId:string;campaignId?:string;groupId?:string})=>Promise<unknown>};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const cleanName=(text:unknown)=>typeof text==='string'&&text.trim()&&!/[\u0000-\u001f\u007f]/.test(text)?text.trim().slice(0,120):undefined;
const valid=(id:unknown,prefix:string):id is string=>typeof id==='string'&&new RegExp('^'+prefix+'-[a-z0-9-]{1,100}$','i').test(id);

export function scopedItems(value:unknown,scope:Scope){
 if(!object(value)||value.status!=='ready'||value.actorId!==scope.actorId||value.sessionId!==scope.sessionId||value.connectionId!==scope.connectionId||!Array.isArray(value.items)||value.items.length>1000)return null;
 return value.items as unknown[];
}
export function portfolioRows(items:unknown[]):ReservationProduct[]{
 return items.flatMap(row=>{
  if(!object(row)||!valid(row.campaignId,'cmp')||!valid(row.groupId,'grp')||!valid(row.productId,'nad'))return [];
  return [{campaignId:row.campaignId,groupId:row.groupId,productId:row.productId,productName:cleanName(row.name),campaignName:cleanName(row.campaignName),groupName:cleanName(row.groupName)}];
 });
}
const id=(p:ReservationProduct)=>JSON.stringify([p.campaignId,p.groupId,p.productId]);
export function joinProducts(...sources:ReservationProduct[][]){
 const seen=new Map<string,ReservationProduct>();
 for(const source of sources)for(const row of source){
  const target=id(row),old=seen.get(target);
  if(!old){seen.set(target,row);continue;}
  const label=(current:string|undefined,value:string|undefined,fallback:string)=>current&&current!==fallback?current:value??current;
  seen.set(target,{...old,productName:label(old.productName,row.productName,row.productId),groupName:label(old.groupName,row.groupName,row.groupId),campaignName:label(old.campaignName,row.campaignName,row.campaignId)});
 }
 return [...seen.values()];
}

// Catalog IPC has a single abortable read per renderer. Traverse each parent
// once, serially, and publish complete groups together, without per-ad reads.
export async function collectShoppingProducts(api:WeeklyCatalog,scope:Scope,current:()=>boolean,append:(products:ReservationProduct[])=>void){
 let partial=false;
 async function read(action:'campaigns'|'groups'|'products',prefix:string,campaignId?:string,groupId?:string){
  if(!current())return [];
  const payload={action,connectionId:scope.connectionId,...(campaignId?{campaignId}:{}),...(groupId?{groupId}:{})};
  const value=await Promise.resolve().then(()=>api.read(payload)).catch(()=>null);
  const rows=scopedItems(value,scope),all=new Map<string,Listing>();
  if(!rows){partial=true;return [];}
  for(const row of rows){
   if(!object(row)||!valid(row.id,prefix)){partial=true;continue;}
   if(!all.has(row.id))all.set(row.id,{id:row.id,name:cleanName(row.name)??row.id,type:typeof row.type==='string'?row.type:null});
  }
  return [...all.values()];
 }
 const campaigns=await read('campaigns','cmp');
 for(const campaign of campaigns){
  if(!current())break;
  if(campaign.type!=='SHOPPING')continue;
  const groups=await read('groups','grp',campaign.id);
  for(const group of groups){
   if(!current())break;
   if(group.type!=='SHOPPING')continue;
   const ads=await read('products','nad',campaign.id,group.id);
   if(current()&&ads.length)append(ads.map(ad=>({campaignId:campaign.id,groupId:group.id,productId:ad.id,campaignName:campaign.name,groupName:group.name,productName:ad.name})));
  }
 }
 return {partial};
}
