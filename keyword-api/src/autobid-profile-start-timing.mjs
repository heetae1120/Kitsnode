// Server-owned saved schedule decides whether this request only registers a future run.
// Never trust a renderer flag to bypass the actual start budget gate.
export function isFutureAdvertisingReservation(profile, at) {
 if(profile?.schedule?.endAction!=='stop_ad')return false;
 const {schedule,settings}=profile,dayMs=86400000,kst=32400000;
 const date=new Date(at+kst).toISOString().slice(0,10);
 const first=schedule.mode==='dated'&&schedule.startDate>date?schedule.startDate:date;
 const midnight=Date.parse(first+'T00:00:00Z')-kst;
 for(let n=0;n<8;n++){
  const base=midnight+n*dayMs,d=new Date(base+kst),current=d.toISOString().slice(0,10);
  if(schedule.mode==='dated'&&(current<schedule.startDate||current>schedule.endDate))continue;
  const day=(d.getUTCDay()+6)%7;
  for(const w of settings.windows)if(w.day===day&&base+w.startMinute*60000<=at&&at<base+w.endMinute*60000)return false;
 }
 for(let n=0;n<8;n++){
  const base=midnight+n*dayMs,d=new Date(base+kst),current=d.toISOString().slice(0,10);
  if(schedule.mode==='dated'&&(current<schedule.startDate||current>schedule.endDate))continue;
  if(settings.windows.some(w=>w.day===(d.getUTCDay()+6)%7&&base+w.startMinute*60000>at))return true;
 }
 return false;
}
