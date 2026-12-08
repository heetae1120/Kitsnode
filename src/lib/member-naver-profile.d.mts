export function fetchNaverProfile(options:{url:string;key:string;accessToken:string;providerToken:string;fetchImpl?:typeof fetch}):Promise<{name:string;phone:string;email:string}|null>;
