const HOUR=3_600_000;
const time=ms=>Number.isSafeInteger(ms)&&ms>=0&&ms<=8.64e15;

// One worker, no automatic start. A delayed wake never replays previous hours.
// The process should expose its stop state to the worker's final authorization.
export function createHourlyBidLoop({
 run,clock=Date.now,queue=setTimeout,cancel=clearTimeout,onResult=()=>{},graceMs=5*60_000,
}={}){
 if(![run,clock,queue,cancel,onResult].every(f=>typeof f==='function')||
   !Number.isSafeInteger(graceMs)||graceMs<1||graceMs>=HOUR)throw TypeError('invalid_loop_configuration');
 let active=false,handle=null,lastHour=null,running=false,generation=0;
 function stop(){
  generation++;active=false;
  if(handle!==null){cancel(handle);handle=null}
 }
 function schedule(delay,version){
  if(active&&version===generation)handle=queue(()=>{
   if(version!==generation)return;
   handle=null;void tick(version);
  },delay);
 }
 async function tick(version){
  if(!active||version!==generation||running)return;
  const t=clock();
  if(!time(t)){stop();return}
  const slot=Math.floor(t/HOUR)*HOUR;
  if((lastHour===null||slot>lastHour)&&t-slot<graceMs){
   lastHour=slot;running=true;
   try{
    const result=await run(t);
    await onResult(result);
    if(result?.status==='needs_review')stop();
   }catch{stop()}
   finally{running=false}
  }
  if(!active||version!==generation)return;
  const after=clock();
  if(!time(after)){stop();return}
  // When work crossed a boundary, re-evaluate immediately. The grace check
  // still rejects late slots and only the current slot can be selected.
  schedule(Math.max(0,slot+HOUR-after),version);
 }
 return Object.freeze({start(){
  if(active||running)return false;
  active=true;schedule(0,++generation);return true;
 },stop,isActive:()=>active});
}
