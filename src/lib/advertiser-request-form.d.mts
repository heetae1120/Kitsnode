import type {AdvertiserRequest} from './advertiser-request';
export type AdvertiserRequestForm={kind:'kitsnode-advertiser-request';version:1;advertiser:{name:string;scopeId:string|null};target:{campaign:{name:string;id:string|null};group:{name:string;id:string|null};product:{name:string;id:string|null}};goal:{objective:'sales'|'roas'|'clicks'|'exposure';targetRoas:number|null;targetCpa:number|null;pcRank:number|null;mobileRank:number|null};preferences:AdvertiserRequest};
export function parseRequestForm(input:unknown):AdvertiserRequestForm|null;
export function requestFormPreferences(doc:AdvertiserRequestForm):AdvertiserRequest|null;
export function requestFormText(doc:AdvertiserRequestForm):string;
export function storedRequestForm(preferences:unknown):AdvertiserRequestForm|null;
export function requestFormMatchesTarget(doc:AdvertiserRequestForm|null,context:{campaignId?:string;campaignName?:string;groupId?:string;groupName?:string;productId:string;productName:string}):boolean;
