const key='kitsnode.naver.agreement.reprompt';
const ttl=10*60*1000;
export async function consentCheckWithDeadline(check,timeoutMs=5000){
 let timer;
 try {
  return await Promise.race([
   Promise.resolve().then(check).catch(()=>({ok:false})),
   new Promise(resolve=>{timer=setTimeout(()=>resolve({ok:false}),timeoutMs)}),
  ]);
 } finally {clearTimeout(timer)}
}
// sessionStorage survives the OAuth round trip but is isolated per browser tab.
// No token or profile information is persisted.
export function claimNaverReconsent(storage,userId,now=Date.now()) {
 if(!storage||typeof userId!=='string'||!userId||!Number.isSafeInteger(now))return false;
 try {
  const userKey=key+':'+userId;
  const previous=JSON.parse(storage.getItem(userKey)||'null');
  if(previous?.userId===userId&&Number.isSafeInteger(previous.at)&&now>=previous.at&&now-previous.at<ttl)return false;
  storage.setItem(userKey,JSON.stringify({userId,at:now}));
  const written=JSON.parse(storage.getItem(userKey)||'null');
  return written?.userId===userId&&written?.at===now;
 }catch{return false}
}
export function clearNaverReconsent(storage,userId){
 try {const userKey=key+':'+userId;const previous=JSON.parse(storage?.getItem(userKey)||'null');if(previous?.userId===userId)storage.removeItem(userKey)}catch{}
}
