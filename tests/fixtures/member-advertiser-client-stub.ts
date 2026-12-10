let row:Record<string,string>|null=null;
let readError=new URLSearchParams(window.location.search).has('failread');
let writes=0;
const fixture={get row(){return row},get writes(){return writes},failRead(){readError=true},allowRead(){readError=false}};
Object.assign(window,{advertiserFixture:fixture});
export function memberBrowserClient(){
  return {auth:{getSession:async()=>({error:null,data:{session:{user:{id:'11111111-1111-4111-8111-111111111111'}}}})},from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:row,error:readError?{message:'unavailable'}:null}},async upsert(value:Record<string,string>){writes++;row=value;return {error:null}}}}};
}
