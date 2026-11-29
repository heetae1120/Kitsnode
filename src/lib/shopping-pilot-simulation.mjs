// Local illustration only. This module has no network, persistence or writer.
const validBid=n=>Number.isSafeInteger(n)&&n>=50&&n<=100000&&n%10===0;
export function simulateShoppingPilot({current,reference,min,max,change}={}){
 if(![current,reference,min,max].every(validBid)||!Number.isSafeInteger(change)||change<10||change>100000||change%10!==0||min>max)return {ok:false,reason:'invalid_input',execution:'disabled'};
 if(current<min||current>max)return {ok:false,reason:'current_outside_bounds',execution:'disabled'};
 const target=Math.max(min,Math.min(max,reference));
 const proposed=current+Math.max(-change,Math.min(change,target-current));
 return {ok:true,current,proposed,execution:'disabled'};
}
