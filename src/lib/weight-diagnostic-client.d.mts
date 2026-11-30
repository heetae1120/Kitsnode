export type WeightDiagnostic={observedAt:number;pc:number|null;mobile:number|null;contentBidAmountEnabled:boolean|null;contentBidWeightEnabled:boolean|null};
export function readWeightDiagnostic(options:{token:string;target:'qp1000c'|'qp2000c';connectionId:string;campaignId:string;groupId:string;productId:string;signal:AbortSignal;fetcher?:typeof fetch}):Promise<WeightDiagnostic>;
