export type QpOneShotResult={status:'restored'|'blocked'|'forward_unconfirmed'|'restore_blocked'|'restore_unconfirmed'|'unconfirmed'|'audit_unconfirmed';retry:'disabled'};
export function createQp1000cOneShotClient(options?:{enabled?:boolean;fetcher?:typeof fetch}):{execute(token:string,signal:AbortSignal):Promise<QpOneShotResult>}|undefined;
