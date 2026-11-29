import type {ShoppingPreviewClient,RankEstimate} from './shopping-preview-client.mjs';
export function readUnikimRankDiagnostic(args:{client:ShoppingPreviewClient;token:string;signal:AbortSignal;isCurrent:()=>boolean;pcPosition:number;mobilePosition:number}):Promise<RankEstimate>;
