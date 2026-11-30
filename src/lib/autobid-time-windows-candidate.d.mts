export type TimedBidWindow = {day:number;startMinute:number;endMinute:number;pcRank:number;mobileRank:number;maxBid:number};
export function validTimeWindows(windows:unknown,minBid:number,maxBid:number):boolean;
export function parseWindowTime(text:string,end?:boolean):number|null;
export function formatWindowTime(minutes:number):string;
export function fullWeekWindows(input:{pcRank:number;mobileRank:number;maxBid:number}):TimedBidWindow[]|null;
export function weeklyCoverage(windows:unknown,minBid:number,maxBid:number):{coveredMinutes:number;uncoveredMinutes:number;fullWeek:boolean}|null;
