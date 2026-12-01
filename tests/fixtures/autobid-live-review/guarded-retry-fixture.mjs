// Isolated test fixture: not a production withdrawal handler.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
export function createGuardedRetryDelete({supabase,readOperators}){
 if(typeof supabase?.rpc!=='function'||typeof supabase?.auth?.admin?.getUserById!=='function'||typeof readOperators!=='function')throw Error('invalid_configuration');
 return async({subject})=>{try{
  const raw=readOperators(),operators=typeof raw==='string'?raw.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean):[];
  if(!uuid(subject)||!operators.length||!operators.every(uuid)||new Set(operators).size!==operators.length||raw!==readOperators())return false;
  const {data,error}=await supabase.rpc('kits_autobid_withdraw_guarded',{p_subject:subject,p_operator_ids:operators});
  if(error||!['complete','not_found'].includes(data))return false;
  const check=await supabase.auth.admin.getUserById(subject);
  return check?.error?.status===404&&check.error.code==='user_not_found';
 }catch{return false}};
}
