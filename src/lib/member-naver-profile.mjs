export async function fetchNaverProfile({url,key,accessToken,providerToken,fetchImpl=fetch}) {
 try {
  const origin=new URL(url);if(origin.protocol!=='https:'||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(origin.origin)||origin.href!==origin.origin+'/')return null;
  if(!key||!accessToken||!providerToken)return null;
  const response=await fetchImpl(`${origin.origin}/functions/v1/kitsnode-naver-profile`,{method:'POST',headers:{'content-type':'application/json',apikey:key,authorization:`Bearer ${accessToken}`},body:JSON.stringify({providerToken}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)return null;const data=await response.json();if(data?.ok!==true||!data.profile)return null;
  const {name,phone,email}=data.profile;return [name,phone,email].every(x=>typeof x==='string')?{name,phone,email}:null;
 }catch{return null}
}
