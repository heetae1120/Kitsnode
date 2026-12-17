/** Read-only preparation work. Drain each pair before returning or failing so
 * a late read cannot overlap the caller's subsequent advertising changes. */
export async function preparationReads<T>(items:readonly T[],read:(item:T)=>Promise<void>):Promise<void>{
 for(let i=0;i<items.length;i+=2){
  const results=await Promise.allSettled(items.slice(i,i+2).map(item=>Promise.resolve().then(()=>read(item))));
  const failed=results.find((r):r is PromiseRejectedResult=>r.status==='rejected');
  if(failed)throw failed.reason;
 }
}
