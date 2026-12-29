import {useEffect,useState} from 'react';
import type {MonitoredProduct} from './product-advertising-monitor';
import type {PortfolioApi} from './registered-products';

type Identity={actorId:string;sessionId:string};
const key=(target:MonitoredProduct)=>[target.campaignId,target.groupId,target.productId].join(':');
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const scopedId=(value:unknown,prefix:string):value is string=>typeof value==='string'&&new RegExp('^'+prefix+'-[A-Za-z0-9-]{1,100}$').test(value);

export function OperatingProductPicker({identity,connectionId,api,selected,onChoose,onFind}:{identity:Identity;connectionId:string;api?:PortfolioApi;selected?:MonitoredProduct|null;onChoose:(target:MonitoredProduct)=>void;onFind:()=>void}){
 const [products,setProducts]=useState<MonitoredProduct[]>([]),[message,setMessage]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{
  if(!api)return;
  let active=true;
  setMessage('상품 목록 조회 중…');
  const read=async()=>{
   try{
    const result=await api.list({connectionId});
    if(!active)return;
    if(!object(result)||result.status!=='ready'||result.actorId!==identity.actorId||result.sessionId!==identity.sessionId||result.connectionId!==connectionId||!Array.isArray(result.items))throw Error();
    const next=result.items.flatMap(item=>object(item)&&scopedId(item.campaignId,'cmp')&&scopedId(item.groupId,'grp')&&scopedId(item.productId,'nad')&&typeof item.name==='string'&&item.name.trim()?[{campaignId:item.campaignId,groupId:item.groupId,productId:item.productId,productName:item.name,campaignName:typeof item.campaignName==='string'?item.campaignName:undefined,groupName:typeof item.groupName==='string'?item.groupName:undefined}]:[]);
    setProducts([...new Map(next.map(item=>[key(item),item])).values()]);setMessage('');
   }catch{if(active){setProducts([]);setMessage('상품 목록을 확인하지 못했습니다.');}}
  };
  void read();return()=>{active=false;};
 },[api,connectionId,identity.actorId,identity.sessionId,reload]);
 const activeKey=selected?key(selected):'';
 const choices=selected&&!products.some(product=>key(product)===activeKey)?[selected,...products]:products;
 return <div className="attached-bid-picker">
  <label>운영 상품<select value={activeKey} onChange={event=>{const next=choices.find(item=>key(item)===event.target.value);if(next)onChoose(next);}}><option value="" disabled>상품 선택</option>{choices.map(item=><option key={key(item)} value={key(item)}>{item.productName??'선택 상품'}{choices.some(other=>other.productName===item.productName&&key(other)!==key(item))&&item.groupName?' · '+item.groupName:''}</option>)}</select></label>
  <button type="button" onClick={onFind}>네이버 상품 찾아보기</button>
  {message&&<span role="status">{message} {message.endsWith('못했습니다.')&&<button type="button" onClick={()=>setReload(n=>n+1)}>다시 조회</button>}</span>}
 </div>;
}
