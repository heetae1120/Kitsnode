export const DEMO_NOW:number;
export const identity:Readonly<{actorId:string;sessionId:string}>;
export const connectionId:string,productId:string,defaultCsv:string;
export const scenarios:Readonly<Record<string,string>>;
export function parseCsv(csv:string):Map<string,Record<string,number|null>>;
export type SyntheticPreview={status:'ready';actorId:string;sessionId:string;connectionId:string;productId:string;reportId:string;reportStatus:'partial';report:Record<string,unknown>};
export function makeSyntheticPreview(options:{scenario?:string;csv?:string;since?:string;until?:string;hash:(text:string)=>string|Promise<string>}):Promise<SyntheticPreview>;
