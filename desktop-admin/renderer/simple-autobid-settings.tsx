import {useEffect,useLayoutEffect,useRef,useState,type FormEvent} from 'react';
import {validProductSettings,type ProductSettings,type ProductWindow} from '../../src/components/agency/autobid-product-settings-panel';
import {WheelTimePicker,formatPickerTime} from './wheel-time-picker';
import {ScheduleWeekEditor} from './schedule-week-editor';
export type SettingsSave=(input:{connectionId:string;productId:string;operationId:string;expectedRevision:number;settings:ProductSettings})=>Promise<{status:'saved';revision:number}|{status:'conflict'|'unavailable'}>;
const days=['월','화','수','목','금','토','일'];
const nativeMinutes=(value:string)=>{const [hour,minute]=value.split(':').map(Number);return value&&Number.isInteger(hour)&&Number.isInteger(minute)?hour*60+minute:null;};
const number=(s:string)=>/^(0|[1-9][0-9]{0,9})$/.test(s)?Number(s):NaN;
export function SimpleAutobidSettings({connectionId,productId,productName,initial,revision,save,onDirty,disabled=false,disabledReason,onChange,hideSave=false,stage,onSaveBlocked,studio=false}:{studio?:boolean;connectionId:string;productId:string;productName:string;initial:ProductSettings|null;revision:number;save:SettingsSave;onDirty:()=>void;disabled?:boolean;disabledReason?:string;onChange?:(settings:ProductSettings|null)=>void;hideSave?:boolean;stage?:2|3|4;onSaveBlocked?:(blocked:boolean)=>void}){
 const [min,setMin]=useState(String(initial?.minBid??50)),[max,setMax]=useState(String(initial?.maxBid??1000)),[change,setChange]=useState(String(initial?.maxChange??50)),[budget,setBudget]=useState(initial?.dailyBudget==null?'':String(initial.dailyBudget));
 const first=initial?.windows[0];
 const [selected,setSelected]=useState(initial?[...new Set(initial.windows.map(w=>w.day))]:[0,1,2,3,4,5,6]);
 const [start,setStart]=useState(first?.startMinute??540),[end,setEnd]=useState(first?.endMinute??1080),[pc,setPc]=useState(first?.pcRank??1),[mobile,setMobile]=useState(first?.mobileRank??1);
 const uniform=!initial||initial.windows.every(w=>w.startMinute===first?.startMinute&&w.endMinute===first?.endMinute&&w.pcRank===first?.pcRank&&w.mobileRank===first?.mobileRank&&w.maxBid===initial.maxBid)&&new Set(initial.windows.map(w=>w.day)).size===initial.windows.length;
 const [replaceSchedule,setReplaceSchedule]=useState(uniform),[busy,setBusy]=useState(false),[message,setMessage]=useState('');const active=useRef(true),pending=useRef(false);
 const [customWindows,setCustomWindows]=useState(initial?.windows.map(w=>({...w}))??[]);
 const [nextDay,setNextDay]=useState(false),[schedulePending,setSchedulePending]=useState(false);
 const windows=replaceSchedule?selected.flatMap(day=>nextDay?[{day,startMinute:start,endMinute:1440,pcRank:pc,mobileRank:mobile,maxBid:number(max)},...(end>0?[{day:(day+1)%7,startMinute:0,endMinute:end,pcRank:pc,mobileRank:mobile,maxBid:number(max)}]:[])]:[{day,startMinute:start,endMinute:end,pcRank:pc,mobileRank:mobile,maxBid:number(max)}]):customWindows;
 const changeHandler=useRef(onChange);changeHandler.current=onChange;
 useLayoutEffect(()=>{onSaveBlocked?.(schedulePending);},[schedulePending,onSaveBlocked]);
 const valueKey=JSON.stringify({minBid:number(min),maxBid:number(max),maxChange:number(change),dailyBudget:number(budget),windows});
 useLayoutEffect(()=>{const settings=JSON.parse(valueKey);changeHandler.current?.(validProductSettings(settings)&&Number(settings.dailyBudget)>0&&(!schedulePending||stage===2)&&!(replaceSchedule&&nextDay&&end>start)?settings:null);},[valueKey,replaceSchedule,nextDay,end,start,schedulePending,stage]);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const edit=(fn:()=>void)=>{onDirty();setMessage('');fn();};
 const updateWindow=(index:number,change:Partial<ProductWindow>)=>edit(()=>setCustomWindows(previous=>previous.map((row,i)=>i===index?{...row,...change}:row)));
 const enterCustom=()=>edit(()=>{setCustomWindows(windows);setReplaceSchedule(false);});
 const addWindow=()=>edit(()=>{const last=customWindows.at(-1);const sameDay=!!last&&last.endMinute+60<=1440;const startMinute=sameDay?last.endMinute:540;const day=last?(sameDay?last.day:(last.day+1)%7):0;setCustomWindows(previous=>[...previous,{day,startMinute,endMinute:startMinute+60,pcRank:pc,mobileRank:mobile,maxBid:number(max)}]);});
 async function submit(e:FormEvent){
  e.preventDefault();if(hideSave||pending.current||disabled)return;
  if(replaceSchedule&&nextDay&&end>start){setMessage('다음 날 종료 시간은 시작 시각과 같거나 이전 시각으로 선택해 주세요. 한 일정은 최대 24시간입니다.');return;}
  const settings={minBid:number(min),maxBid:number(max),maxChange:number(change),dailyBudget:number(budget),windows};
  if(!validProductSettings(settings)||!(Number(settings.dailyBudget)>0)){setMessage('금액, 운영 요일·시간을 확인해 주세요. 일일 예산은 1원 이상 입력해 주세요.');return;}
  pending.current=true;setBusy(true);onDirty();
  try{const result=await save({connectionId,productId,operationId:crypto.randomUUID(),expectedRevision:revision,settings});if(active.current)setMessage(result.status==='saved'?'설정을 저장했습니다.':result.status==='conflict'?'설정이 변경됐습니다. 다시 불러와 주세요.':'저장 결과를 확인하지 못했습니다. 다시 불러와 주세요.');}
  catch{if(active.current)setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 주세요.');}
  finally{if(active.current){pending.current=false;setBusy(false);}}
 }
 return <section className={'simple-autobid-settings'+(studio?' studio-direct-settings':'')} aria-label="상품별 자동입찰 설정" hidden={stage===4}>{!stage&&!studio&&<h3>{productName} · 입찰 설정</h3>}{disabled&&<p>{disabledReason??'현재 수정할 수 없습니다. 운영 상태 또는 설정 조회 결과를 확인해 주세요.'}</p>}<form onSubmit={submit}>
 <fieldset hidden={stage===3} disabled={busy||disabled}><legend>{studio?'입찰 금액·목표 순위':'입찰 조건'}</legend><div className="simple-settings-grid">
 <label>최소 입찰가 (원)<input type="number" min="50" max="100000" step="10" value={min} onChange={e=>edit(()=>setMin(e.target.value))}/></label>
 <label>최대 입찰가 (원)<input type="number" min="50" max="100000" step="10" value={max} onChange={e=>edit(()=>setMax(e.target.value))}/></label>
 <label>입찰 조정 중지 기준 (원)<input type="number" min="1" max="1000000000" step="1" value={budget} onChange={e=>edit(()=>setBudget(e.target.value))}/></label>
 <label>1회 변경 금액 (원)<input type="number" min="10" max="100000" step="10" value={change} onChange={e=>edit(()=>setChange(e.target.value))}/></label>
 {replaceSchedule&&<label>PC 목표 순위<select value={pc} onChange={e=>edit(()=>setPc(Number(e.target.value)))}>{[1,2,3].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>}</div><p className="scope-note"> {studio?'자동 종료 기준과 네이버애즈 캠페인 하루 예산은 별도로 관리됩니다.':'중지 기준에 도달하면 입찰 조정만 멈춥니다. 캠페인 하루 예산은 별도입니다.'}</p>{!replaceSchedule&&<p>시간대별 목표 순위는 다음 단계에서 수정할 수 있습니다.</p>}</fieldset>
 <fieldset hidden={stage===2} disabled={busy||disabled}><legend>{studio?'광고가 진행될 시간':'요일·시간'}</legend>
 {!replaceSchedule&&studio?<section className="direct-windows" aria-label="요일별 운영 구간">
 <div className="board-card-heading"><div><strong>요일별 시간</strong><p>기존 시간대별 설정을 여기서 직접 고칠 수 있습니다.</p></div><button type="button" onClick={()=>edit(()=>setReplaceSchedule(true))}>공통 시간으로 전환</button></div>
 {customWindows.map((row,index)=><div className="direct-window" key={index}>
  <label>요일<select value={row.day} onChange={event=>updateWindow(index,{day:Number(event.target.value)})}>{days.map((d,i)=><option key={d} value={i}>{d}</option>)}</select></label>
  <label>시작<input type="time" value={formatPickerTime(row.startMinute)} onChange={event=>{const value=nativeMinutes(event.target.value);if(value!==null)updateWindow(index,{startMinute:value});}}/></label>
  <label>종료<input type="time" value={row.endMinute===1440?'':formatPickerTime(row.endMinute)} onChange={event=>{const value=nativeMinutes(event.target.value);if(value!==null)updateWindow(index,{endMinute:value});}}/></label>
  <button type="button" aria-pressed={row.endMinute===1440} onClick={()=>updateWindow(index,{endMinute:1440})}>24:00</button>
  <label>PC 순위<select value={row.pcRank} onChange={event=>updateWindow(index,{pcRank:Number(event.target.value)})}>{[1,2,3].map(n=><option key={n} value={n}>{n}위</option>)}</select></label>
  <label>최대 입찰가<input type="number" min={number(min)||50} max={number(max)||100000} step="10" value={Number.isFinite(row.maxBid)?row.maxBid:''} onChange={event=>updateWindow(index,{maxBid:number(event.target.value)})}/></label>
  <button type="button" aria-label={`${index+1}번 구간 삭제`} onClick={()=>edit(()=>setCustomWindows(previous=>previous.filter((_,i)=>i!==index)))}>구간 삭제</button>
 </div>)}
 <button type="button" disabled={customWindows.length>=42} onClick={addWindow}>+ 운영 구간 추가</button>
 {customWindows.length>0&&!validProductSettings({minBid:number(min),maxBid:number(max),maxChange:number(change),dailyBudget:number(budget)||1,windows})&&<p role="status">요일별 시간의 겹침과 입찰 범위를 확인한 뒤 저장하세요.</p>}
 </section>:!replaceSchedule?<><p>요일별·시간대별 설정을 유지합니다. 시간표에서 개별 구간을 수정할 수 있습니다.</p><details><summary>목표 순위·입찰 상한 보기</summary>{customWindows.map((w,i)=><p key={i}>{days[w.day]} {formatPickerTime(w.startMinute)}~{formatPickerTime(w.endMinute)} · PC {w.pcRank}위 / 모바일 {w.mobileRank}위 · 최대 {w.maxBid.toLocaleString('ko-KR')}원</p>)}</details><button type="button" onClick={()=>edit(()=>setReplaceSchedule(true))}>모든 요일을 같은 시간표로 다시 설정</button></>:<>
 <div className="simple-day-buttons" role="group" aria-label="운영 요일">{days.map((label,day)=><button key={day} type="button" aria-pressed={selected.includes(day)} onClick={()=>edit(()=>setSelected(current=>current.includes(day)?current.filter(x=>x!==day):[...current,day].sort()))}>{label}</button>)}</div>
 <div className="simple-day-presets"><button type="button" onClick={()=>edit(()=>setSelected([0,1,2,3,4,5,6]))}>매일</button><button type="button" onClick={()=>edit(()=>setSelected([0,1,2,3,4]))}>평일</button><button type="button" onClick={()=>edit(()=>setSelected([5,6]))}>주말</button><button type="button" onClick={()=>edit(()=>{setNextDay(false);setStart(0);setEnd(1440);})}>하루 종일</button></div>
 <div className="schedule-direct-times">
  <label>시작 시각 직접 입력<input type="time" aria-label="시작 시각 직접 입력" value={formatPickerTime(start)} disabled={busy||disabled} onChange={e=>{const [h,m]=e.target.value.split(':').map(Number);if(Number.isInteger(h)&&Number.isInteger(m))edit(()=>setStart(h*60+m));}}/></label>
  <label>종료 시각 직접 입력<input type="time" aria-label="종료 시각 직접 입력" value={end===1440?'':formatPickerTime(end)} disabled={busy||disabled} onChange={e=>{const [h,m]=e.target.value.split(':').map(Number);if(Number.isInteger(h)&&Number.isInteger(m))edit(()=>setEnd(h*60+m));}}/></label>
  <button type="button" disabled={busy||disabled} onClick={()=>edit(()=>{setNextDay(false);setEnd(1440);})} aria-pressed={end===1440}>자정에 종료</button>
 </div>
 {!studio&&<div className="wheel-time-pair"><WheelTimePicker label="시작 시간" value={start} onChange={value=>edit(()=>setStart(value))} disabled={busy||disabled}/><WheelTimePicker label="종료 시간" value={end} onChange={value=>edit(()=>setEnd(value))} allowEndOfDay={!nextDay} disabled={busy||disabled}/></div>}
 <label className={studio?'studio-overnight':'time-wheel-fine'}><input type="checkbox" checked={nextDay} onChange={e=>edit(()=>{setNextDay(e.target.checked);if(e.target.checked&&end===1440)setEnd(0);})}/>다음 날 종료</label>
 <p className="schedule-summary">{selected.map(day=>days[day]).join('·')||'요일 선택 필요'} {formatPickerTime(start)}~{nextDay?'다음 날 ':''}{formatPickerTime(end)} · 한국 시간</p>
 {!nextDay&&start>=end&&<p role="alert">종료 시간을 시작 시간보다 뒤로 선택하거나 ‘다음 날 종료’를 선택해 주세요.</p>}
 {nextDay&&end>start&&<p role="alert">다음 날 종료 시간은 시작 시각과 같거나 이전 시각으로 선택해 주세요. 한 일정은 최대 24시간입니다.</p>}
 </>}
 {studio?replaceSchedule&&<button type="button" onClick={enterCustom}>요일별로 다른 시간 사용</button>:<details><summary>시간대별로 다르게 설정</summary><ScheduleWeekEditor onPendingChange={setSchedulePending} windows={windows} minBid={number(min)} maxBid={number(max)} disabled={busy||disabled} onChange={next=>edit(()=>{setCustomWindows(next);setReplaceSchedule(false);})}/></details>}
 </fieldset>{schedulePending&&<p role="status">{stage===2?'미완료 시간표 편집이 있습니다. 다음 기간·시간표 단계에서 적용하거나 닫은 뒤 저장해 주세요.':'시간표 편집을 마친 뒤 ‘시간표에 적용’을 눌러 주세요. 적용 전에는 저장하거나 운영을 켤 수 없습니다.'}</p>}{!hideSave&&<button type="submit" disabled={busy||disabled||schedulePending}>{busy?'저장 중…':'설정 저장'}</button>}<p role="status">{message}</p></form></section>;
}
