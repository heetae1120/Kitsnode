import {createRoot} from 'react-dom/client';
import {ConnectedProductWorkspace} from '../renderer/connected-product-workspace';
declare global {interface Window{profileGateCall:(channel:string,input?:unknown)=>Promise<unknown>}}
const call=(channel:string,input?:unknown)=>window.profileGateCall(channel,input);
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'},connectionId='33333333-3333-4333-8333-333333333333';
const session={status:()=>call('session')},catalog={read:(input:unknown)=>call('catalog',input)},drafts={read:(input:unknown)=>call('draft-read',input),save:async()=>({status:'unavailable' as const})},requests={read:()=>call('request')},profiles={request:(input:Record<string,unknown>)=>call('profiles',input)},controls={status:(input:unknown)=>call('status',input),startSaved:(input:unknown)=>call('start-saved',input),start:(input:unknown)=>call('start',input),stop:(input:unknown)=>call('stop',input)};
createRoot(document.getElementById('root')!).render(<ConnectedProductWorkspace identity={identity} accounts={[{scopeId:connectionId,name:'합성 광고주'}]} session={session} catalog={catalog} drafts={drafts} requests={requests} advertisingProfiles={profiles} executionControls={controls}/>);
