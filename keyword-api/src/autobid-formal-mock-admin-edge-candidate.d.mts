export function createFormalMockAdminEdgeCandidate(options?: {
 env?: Record<string,string|undefined>;
 verifySession?: (token:string)=>Promise<{id:string;sessionId:string}|null>;
 readOperators?: ()=>string;
 allowRequest?: (actor:string)=>Promise<boolean>;
 serviceClient?: {rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>};
 clock?: ()=>number;
}): (request:Request)=>Promise<Response>;
