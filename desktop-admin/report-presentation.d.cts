export type DailyReportRow={date:string;status:'observed'|'no_data'|'unavailable';cost:number|null;impressions:number|null;clicks:number|null;conversions:number|null;conversionRevenue:number|null;ctr:number|null};
export type DailyReportPresentationInput={grain:'day';conversionScope:'all_conversions';rows:DailyReportRow[]};
export function buildReportPresentation(daily:DailyReportPresentationInput):{summary:string[];feedback:string[];limitations:string[]};
export function renderDailyCharts(daily:DailyReportPresentationInput):string;
