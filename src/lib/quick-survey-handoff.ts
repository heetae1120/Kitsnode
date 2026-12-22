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
export function surveyHandoffFields(mode:Mode,item:unknown,price:unknown){
  if(typeof item!=='string'||!itemIsSafe(item)||/\/\/|^[a-z][\w+.-]*:/i.test(item.trim()))return null;
  const name=item.trim().slice(0,mode==='player'?60:100);
  const amount=mode==='starter'&&typeof price==='number'?readAmount('price',String(price)):null;
  if(!name&&typeof amount!=='number')return null;
  return {item:name,...(typeof amount==='number'?{price:amount}:{})};
}

/** Declining the transfer must not clear a previously saved diagnosis. */
export function clearSurveyHandoff():void{
  try{storage()?.removeItem(KEY);}catch{/* Session storage may be disabled. */}
}

export function saveSurveyHandoff(mode:Mode,item:string,price:number|null):boolean{
  try{
    const store=storage();
    if(!store)return false;
    store.removeItem(KEY);
    const data=surveyHandoffFields(mode,item,price);
    if(!data)return false;
    store.setItem(KEY,JSON.stringify({mode,at:Date.now(),...data}));
    return true;
  }catch{return false;}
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
    return surveyHandoffFields(mode,saved.item,saved.price);
  }catch{return null;}
}
