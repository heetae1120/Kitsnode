import {useState} from 'react';
import {renderHourlyDay} from '../report-presentation.cjs';

type Slot={date:string;hour:number;observed:boolean;cost:number|null;purchaseRevenue:number|null;roas:number|null};

/** Date navigation is local to this validated snapshot; it never refetches or
 * turns a missing observation into zero. Remounted for each new report ID. */
export function HourlyPerformance({slots,selectedOnly=false}:{slots:Slot[];selectedOnly?:boolean}){
 const dates=[...new Set(slots.map(row=>row.date))];
 const [selected,setSelected]=useState(()=>dates.find(date=>slots.some(row=>row.date===date&&row.observed))||dates[0]);
 const date=dates.includes(selected)?selected:dates[0],index=dates.indexOf(date);
 const expected=selectedOnly?slots.filter(row=>row.date===date).length:24;
 const observed=slots.filter(row=>row.date===date&&row.observed).length;
 if(!date)return null;
 return <section className="hourly-performance" aria-label="날짜별 시간 성과">
  <h4>날짜별 시간 성과</h4>
  <p>한국 시간 · 광고비·구매 전환 매출·구매 ROAS를 확인합니다. 일별 전체 전환 지표와 집계 범위가 다릅니다.</p>
  <div className="hourly-date-navigation">
   <button type="button" aria-label="이전 날짜 시간 실적" disabled={index<=0} onClick={()=>setSelected(dates[index-1])}>이전 날짜</button>
   <label>시간별 조회 날짜<select value={date} onChange={event=>setSelected(event.target.value)}>{dates.map(day=><option key={day} value={day}>{day} · {slots.filter(row=>row.date===day&&row.observed).length}/{selectedOnly?slots.filter(row=>row.date===day).length:24}시간 확인</option>)}</select></label>
   <button type="button" aria-label="다음 날짜 시간 실적" disabled={index>=dates.length-1} onClick={()=>setSelected(dates[index+1])}>다음 날짜</button>
  </div>
  <p className="hourly-coverage" role="status">{date} · 확인된 시간 {observed}/{expected} · 미확인 {expected-observed}시간</p>
  <div className="hourly-day-content" dangerouslySetInnerHTML={{__html:renderHourlyDay(slots,date,{selectedOnly})}}/>
 </section>;
}
