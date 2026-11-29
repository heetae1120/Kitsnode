export type ApprovalStatus = {status:'approved';expiresAt:string}|{status:'revoked'|'expired'|'not_approved'|'already_used'};
export function createQp1000cOwnerApprovalClient(options?:{enabled?:boolean;fetcher?:typeof fetch}):{request(token:string,action:'approve'|'revoke'|'status',signal:AbortSignal):Promise<ApprovalStatus>}|undefined;
