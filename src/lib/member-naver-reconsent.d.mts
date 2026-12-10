export function claimNaverReconsent(storage:Storage|null,userId:string,now?:number):boolean;
export function clearNaverReconsent(storage:Storage|null,userId:string):void;
export function consentCheckWithDeadline(check:()=>Promise<{ok:boolean;accepted?:boolean}>,timeoutMs?:number):Promise<{ok:boolean;accepted?:boolean}>;
