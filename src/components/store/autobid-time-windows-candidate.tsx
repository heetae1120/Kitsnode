'use client';

import {useRef, useState, type FormEvent} from 'react';
import {formatWindowTime,parseWindowTime,validTimeWindows,fullWeekWindows,weeklyCoverage,type TimedBidWindow} from '@/lib/autobid-time-windows-candidate.mjs';
import {StoreButton} from './store-ui';

type Draft = Omit<TimedBidWindow,'startMinute'|'endMinute'> & {start:string;end:string};
const days=['월','화','수','목','금','토','일'];
const draft=(w:TimedBidWindow):Draft=>({day:w.day,start:formatWindowTime(w.startMinute),end:formatWindowTime(w.endMinute),pcRank:w.pcRank,mobileRank:w.mobileRank,maxBid:w.maxBid});

// Unmounted candidate. Mount only after loading and key by account + revision;
// caller must supply authenticated, version-checked save.
export function AutobidTimeWindowsCandidate({initial,minBid,maxBid,save}:{initial:TimedBidWindow[];minBid:number;maxBid:number;save:(windows:TimedBidWindow[])=>Promise<boolean>}) {
 const [rows,setRows]=useState<Draft[]>(()=>initial.map(draft));
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('한국시간 기준의 모의 설정입니다. 실제 입찰은 변경되지 않습니다.');
 const submitting=useRef(false);
 const parsed=rows.map(({start,end,...row})=>({...row,startMinute:parseWindowTime(start)??-1,endMinute:parseWindowTime(end,true)??-1}));
 const coverage=weeklyCoverage(parsed,minBid,maxBid);
 function update(i:number,changes:Partial<Draft>){setRows(current=>current.map((row,index)=>index===i?{...row,...changes}:row));}
 async function submit(event:FormEvent){
  event.preventDefault();
  if(submitting.current)return;
  const windows=rows.map(({start,end,...row})=>({...row,startMinute:parseWindowTime(start)??-1,endMinute:parseWindowTime(end,true)??-1}));
  if(!validTimeWindows(windows,minBid,maxBid)){setMessage('시간, 순위와 입찰 한도를 확인하고 겹치는 구간을 제거해 주세요.');return;}
  submitting.current=true;setBusy(true);try{setMessage(await save(windows)?'모의 시간대 설정을 저장했습니다.':'저장하지 못했습니다. 최신 설정을 다시 확인해 주세요.');}catch{setMessage('저장 결과를 확인하지 못했습니다. 최신 설정을 다시 확인해 주세요.');}finally{submitting.current=false;setBusy(false);}
 }
 return <form onSubmit={submit} aria-describedby="autobid-schedule-help" className="mt-6 space-y-4">
  <h3 className="text-lg font-semibold">시간대별 모의 입찰 설정</h3>
  <p id="autobid-schedule-help" className="text-sm leading-6">한국시간 기준입니다. 설정하지 않은 시간에는 실행하지 않습니다. 자정을 넘는 구간은 두 개로 나눠 주세요.</p>
  {rows.map((row,i)=><fieldset key={i} disabled={busy} className="rounded-lg border border-gray-300 p-4"><legend className="px-1 font-semibold">시간 구간 {i+1}</legend>
   <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 [&_input]:min-h-11 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-gray-400 [&_input]:bg-white [&_input]:px-3 [&_label]:flex [&_label]:flex-col [&_label]:gap-1 [&_label]:text-sm [&_select]:min-h-11 [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:border-gray-400 [&_select]:bg-white [&_select]:px-3">
    <label>요일 <select value={row.day} onChange={e=>update(i,{day:Number(e.target.value)})}>{days.map((d,n)=><option key={d} value={n}>{d}요일</option>)}</select></label>
    <label>시작 시각 <input type="text" inputMode="numeric" placeholder="09:00" value={row.start} onChange={e=>update(i,{start:e.target.value})}/></label>
    <label>종료 시각 <input type="text" inputMode="numeric" placeholder="18:00" value={row.end} onChange={e=>update(i,{end:e.target.value})}/></label>
    <label>PC 목표 순위 <select value={row.pcRank} onChange={e=>update(i,{pcRank:Number(e.target.value)})}>{[1,2,3].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>
    <label>모바일 목표 순위 <select value={row.mobileRank} onChange={e=>update(i,{mobileRank:Number(e.target.value)})}>{[1,2,3,4].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>
    <label>최대 입찰가 (원) <input type="number" min={minBid} max={maxBid} step="10" value={row.maxBid} onChange={e=>update(i,{maxBid:Number(e.target.value)})}/></label>
   </div>
   <StoreButton type="button" className="store-button--secondary mt-3" aria-label={`시간 구간 ${i+1} 삭제`} onClick={()=>setRows(current=>current.filter((_,index)=>index!==i))}>구간 삭제</StoreButton>
  </fieldset>)}
  <div className="flex flex-wrap gap-2">
   <StoreButton type="button" className="store-button--secondary" disabled={busy||rows.length>=42} onClick={()=>setRows(current=>[...current,{day:0,start:'09:00',end:'18:00',pcRank:1,mobileRank:1,maxBid}])}>구간 추가</StoreButton>
   <StoreButton type="button" className="store-button--secondary" disabled={busy||rows.length!==0} onClick={()=>{const full=fullWeekWindows({pcRank:1,mobileRank:1,maxBid});if(full)setRows(full.map(draft));}}>주 7일 24시간 구간 만들기</StoreButton>
   <StoreButton type="submit" disabled={busy}>{busy?'저장 중…':'모의 설정 저장'}</StoreButton>
  </div>
  {coverage&&<p>{coverage.fullWeek?'일주일 전체 시간이 설정되어 있습니다.':`일주일 중 ${Math.floor(coverage.uncoveredMinutes/60)}시간 ${coverage.uncoveredMinutes%60}분은 설정이 없어 자동 조정하지 않습니다.`}</p>}
  <p>최대 입찰가는 클릭당 입찰 한도이며 일일 광고비 한도가 아닙니다. 목표 순위는 보장되지 않습니다. 현재 입찰가가 새 시간대의 최대가보다 높으면 자동 변경을 멈추고 확인이 필요합니다.</p>
  <p role="status">{message}</p>
 </form>;
}
