export function createNaverProfileHandler(options:{authenticate:(token:string)=>Promise<{naverSubject:string}|null>;fetchImpl?:typeof fetch;origin?:string}):(request:Request)=>Promise<Response>;
