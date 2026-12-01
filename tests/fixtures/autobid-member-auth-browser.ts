// Synthetic browser-only auth stub. Never connects to GoTrue.
let session:{user:{id:string};access_token:string}|null={user:{id:'member-a'},access_token:'token-a'};
let listener:((event:string,s:typeof session)=>void)|undefined;
Object.assign(window,{
 switchAutobidMember:()=>{session={user:{id:'member-b'},access_token:'token-b'};listener?.('SIGNED_IN',session)},
 refreshAutobidTokenSilently:()=>{session={user:{id:'member-a'},access_token:'token-new'}},
});
export function memberBrowserClient(){return {auth:{
 getSession:async()=>({data:{session}}),
 onAuthStateChange:(callback:typeof listener)=>{listener=callback;return {data:{subscription:{unsubscribe(){listener=undefined}}}}},
}}}
