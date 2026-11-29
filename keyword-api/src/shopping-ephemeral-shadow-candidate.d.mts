export interface EphemeralShadowOptions {
 enabled?:boolean;
 fixed?:{ownerId:string;connectionId:string;[key:string]:unknown};
 origin?:string;
 verifySession?:(token:string)=>Promise<{id:string;operator?:boolean}|null>;
 inspect?:(token:string,fixed:EphemeralShadowOptions['fixed'])=>Promise<{ok:true;currentBid:number;inherited:boolean}|null>;
 now?:()=>number;
 randomId?:()=>string;
 ttlMs?:number;
}
export function createEphemeralShadow(options?:EphemeralShadowOptions):((request:Request)=>Promise<Response>) & {readonly instanceId?:string;readonly expiresAt?:number;readonly invalidate?:()=>void};
