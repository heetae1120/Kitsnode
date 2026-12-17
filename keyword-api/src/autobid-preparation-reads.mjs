export async function preparationReads(tasks){
 const results=await Promise.allSettled(tasks.map(task=>Promise.resolve().then(task)));
 const failed=results.find(result=>result.status==='rejected');
 if(failed)throw failed.reason;
 return results.map(result=>result.value);
}
