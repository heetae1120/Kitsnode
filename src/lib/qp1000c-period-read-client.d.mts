export type QpPeriodResult={usePeriod:boolean|null;periodStart:string|null;periodEnd:string|null;status:string|null;userLock:boolean|null;observedAt:string};
export function readQpPeriod(options:{token:string;signal:AbortSignal;fetcher?:typeof fetch}):Promise<QpPeriodResult>;
