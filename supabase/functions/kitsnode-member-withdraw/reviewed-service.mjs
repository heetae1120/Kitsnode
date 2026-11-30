// The transport supplies only the already authenticated/authorized subject.
// The database owns the legal classification, scope, operator snapshot and deletion.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const known=new Set(['complete','admin_protected','protected_reference','retention_review_required','configuration_unavailable','not_found']);
export async function requestReviewedWithdrawal(client,subject){
 if(typeof subject!=='string'||!uuid.test(subject)||typeof client?.rpc!=='function')return 'configuration_unavailable';
 try{
  const {data,error}=await client.rpc('kits_customer_withdraw_reviewed',{p_subject:subject});
  return !error&&known.has(data)?data:'pending';
 }catch{return 'pending';}
}
export function createReviewedWithdrawal({supabase}){
 return async subject=>{
  const result=await requestReviewedWithdrawal(supabase,subject);
  return {status:['complete','admin_protected','protected_reference'].includes(result)?result:'pending'};
 };
}
