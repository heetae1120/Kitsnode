// UI validation; the server independently validates every field and limit.
export function validTimeWindows(windows, minBid, maxBid) {
 if (!Array.isArray(windows) || windows.length < 1 || windows.length > 42 || !Number.isInteger(minBid) || !Number.isInteger(maxBid)) return false;
 const fields=['day','startMinute','endMinute','pcRank','mobileRank','maxBid'];
 if (!windows.every(w => w && typeof w === 'object' && !Array.isArray(w) && Object.keys(w).length === fields.length && fields.every(k => Object.hasOwn(w,k)) && fields.every(k => Number.isInteger(w[k])) && w.day>=0 && w.day<=6 && w.startMinute>=0 && w.startMinute<1440 && w.endMinute>0 && w.endMinute<=1440 && w.startMinute<w.endMinute && w.pcRank>=1 && w.pcRank<=3 && w.mobileRank>=1 && w.mobileRank<=4 && w.maxBid>=minBid && w.maxBid<=maxBid && w.maxBid>=50 && w.maxBid<=100000 && w.maxBid%10===0)) return false;
 return !windows.some((a,i) => windows.some((b,j) => i<j && a.day===b.day && a.startMinute<b.endMinute && b.startMinute<a.endMinute));
}
export function parseWindowTime(text, end=false) {
 if (end && text==='24:00') return 1440;
 if (typeof text!=='string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return null;
 return Number(text.slice(0,2))*60+Number(text.slice(3));
}
export function formatWindowTime(minutes) {
 if (!Number.isInteger(minutes) || minutes<0 || minutes>1440) return '';
 return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
}
// Always explicit: uncovered minutes remain inactive and are never filled in.
export function fullWeekWindows({pcRank,mobileRank,maxBid}) {
 const windows=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank,mobileRank,maxBid}));
 return validTimeWindows(windows,50,100000)?windows:null;
}
export function weeklyCoverage(windows,minBid,maxBid) {
 if(!validTimeWindows(windows,minBid,maxBid))return null;
 const covered=windows.reduce((n,w)=>n+w.endMinute-w.startMinute,0);
 return {coveredMinutes:covered,uncoveredMinutes:10080-covered,fullWeek:covered===10080};
}
