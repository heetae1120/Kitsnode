export type ShoppingPilotResult={campaignStatus:string;groupStatus:string;groupBid:number|null;productStatus:string;productBid:number|null;useGroupBid:boolean|null};
export function readShoppingPilot(args:{client:{catalog:(token:string,body:Record<string,string>,signal:AbortSignal)=>Promise<unknown[]>};token:string;signal:AbortSignal;isCurrent:()=>boolean}):Promise<ShoppingPilotResult>;
