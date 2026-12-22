import {itemIsSafe,readAmount} from './quick-survey';

type Mode='starter'|'player';
const KEY='kitsnode-quick-survey-handoff-v1';
const TTL=10*60*1000;

function storage(){
  if(typeof window==='undefined')return null;
  const query=new URLSearchParams(window.location.search);
  if(['kits_editor','kits_preview','kits_preview_session','kits_live_editor'].some(key=>query.has(key)))return null;
  return window.sessionStorage;
}

// Only carry fields with a corresponding input. Never forward a store URL or the full survey.
function fields(mode:Mode,item:unknown,price:unknown){
  if(typeof item!=='string'||!itemIsSafe(item)||/\/\/|^[a-z][\w+.-]*:/i.test(item.trim()))return null;
  const name=item.trim().slice(0,mode==='player'?60:100);
  const amount=mode==='starter'&&typeof price==='number'?readAmount('price',String(price)):null;
  if(!name&&typeof amount!=='number')return null;
  return {item:name,...(typeof amount==='number'?{price:amount}:{})};
}

export function saveSurveyHandoff(mode:Mode,item:string,price:number|null):void{
  try{
    const store=storage();
    if(!store)return;
    store.removeItem(KEY);
    const data=fields(mode,item,price);
    if(data)store.setItem(KEY,JSON.stringify({mode,at:Date.now(),...data}));
  }catch{/* A blocked tab store must not prevent navigation. */}
}

export function takeSurveyHandoff(mode:Mode){
  try{
    const store=storage();
    const raw=store?.getItem(KEY);
    if(!store||!raw)return null;
    store.removeItem(KEY);
    const saved=JSON.parse(raw);
    if(saved?.mode!==mode||!Number.isSafeInteger(saved.at))return null;
    const age=Date.now()-saved.at;
    if(age<0||age>=TTL)return null;
    return fields(mode,saved.item,saved.price);
  }catch{return null;}
}
