import {useEffect,useId,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react';

const pad=(n:number)=>String(n).padStart(2,'0');
export const formatPickerTime=(minute:number)=>`${pad(Math.floor(minute/60))}:${pad(minute%60)}`;

/** A scroll-snap wheel. No text entry: mouse wheel, drag, click and keys agree. */
function WheelColumn({label,value,values,onChange,disabled=false}:{label:string;value:number;values:number[];onChange:(value:number)=>void;disabled?:boolean}){
 const root=useRef<HTMLDivElement>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),drag=useRef<{id:number;y:number;top:number}|null>(null);
 const id=useId(),index=Math.max(0,values.indexOf(value)),rowHeight=36;
 const latest=useRef({values,onChange,disabled,value});latest.current={values,onChange,disabled,value};
 useEffect(()=>{const el=root.current;if(el&&Math.abs(el.scrollTop-index*rowHeight)>1)el.scrollTop=index*rowHeight;},[index]);
 // Collapsing a wizard step can reset the browser's scroll position. That is
 // layout, not a user edit: restore the selected row when the step reappears.
 useEffect(()=>{const el=root.current;if(!el)return;const observer=new ResizeObserver(()=>{if(!el.getClientRects().length||drag.current)return;const current=latest.current,top=Math.max(0,current.values.indexOf(current.value))*rowHeight;if(Math.abs(el.scrollTop-top)>1)el.scrollTop=top;});observer.observe(el);return()=>observer.disconnect();},[]);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);},[]);
 function settle(){if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>{const el=root.current,current=latest.current;if(!el||!el.getClientRects().length)return;if(current.disabled){el.scrollTop=Math.max(0,current.values.indexOf(current.value))*rowHeight;return;}const i=Math.max(0,Math.min(current.values.length-1,Math.round(el.scrollTop/rowHeight)));el.scrollTop=i*rowHeight;if(current.values[i]!==current.value)current.onChange(current.values[i]);},100);}
 function key(e:KeyboardEvent<HTMLDivElement>){if(disabled)return;if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey){if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))e.preventDefault();return;}let next=index;if(e.key==='ArrowDown')next++;else if(e.key==='ArrowUp')next--;else if(e.key==='PageDown')next+=5;else if(e.key==='PageUp')next-=5;else if(e.key==='Home')next=0;else if(e.key==='End')next=values.length-1;else return;e.preventDefault();onChange(values[Math.max(0,Math.min(values.length-1,next))]);}
 function pointer(e:PointerEvent<HTMLDivElement>){if(disabled||e.button!==0)return;drag.current={id:e.pointerId,y:e.clientY,top:e.currentTarget.scrollTop};e.currentTarget.setPointerCapture(e.pointerId);}
 return <div className="time-wheel-column"><span id={`${id}-label`} className="time-wheel-caption">{label}</span><div ref={root} role="listbox" aria-labelledby={`${id}-label`} aria-disabled={disabled} aria-activedescendant={`${id}-${index}`} tabIndex={disabled?-1:0} className="time-wheel" onScroll={settle} onKeyDown={key} onPointerDown={pointer} onPointerMove={e=>{if(drag.current?.id===e.pointerId)e.currentTarget.scrollTop=drag.current.top+drag.current.y-e.clientY;}} onPointerUp={e=>{if(drag.current?.id===e.pointerId){const moved=Math.abs(e.clientY-drag.current.y)>4;drag.current=null;e.currentTarget.releasePointerCapture(e.pointerId);if(moved){e.preventDefault();settle();}else{const offset=e.clientY-e.currentTarget.getBoundingClientRect().top+e.currentTarget.scrollTop-rowHeight,i=Math.max(0,Math.min(values.length-1,Math.floor(offset/rowHeight)));if(values[i]!==value)onChange(values[i]);}}}} onPointerCancel={()=>{drag.current=null;settle();}}>
  {values.map((n,i)=><div id={`${id}-${i}`} key={n} role="option" aria-selected={n===value} className={n===value?'time-wheel-option is-selected':'time-wheel-option'} onClick={()=>{if(!disabled)onChange(n);}}>{pad(n)}</div>)}
 </div></div>;
}

export function WheelTimePicker({label,value,onChange,allowEndOfDay=false,step=5,disabled=false}:{label:string;value:number;onChange:(minute:number)=>void;allowEndOfDay?:boolean;step?:1|5;disabled?:boolean}){
 const [fine,setFine]=useState(step===1||value%5!==0),hour=Math.floor(value/60),minute=value%60;
 const hours=Array.from({length:allowEndOfDay?25:24},(_,i)=>i),minutes=hour===24?[0]:Array.from({length:fine?60:12},(_,i)=>i*(fine?1:5));
 const minuteOptions=minutes.includes(minute)?minutes:[...minutes,minute].sort((a,b)=>a-b);
 return <fieldset className="wheel-time-picker" disabled={disabled}><legend>{label}</legend><div className="wheel-time-columns">
  <WheelColumn label={`${label} 시`} value={hour} values={hours} onChange={h=>onChange(h===24?1440:h*60+minute)} disabled={disabled}/><span className="time-wheel-colon" aria-hidden="true">:</span>
  <WheelColumn label={`${label} 분`} value={minute} values={minuteOptions} onChange={m=>onChange(hour*60+m)} disabled={disabled||hour===24}/>
 </div><label className="time-wheel-fine"><input type="checkbox" checked={fine} disabled={disabled} onChange={e=>setFine(e.target.checked)}/>1분 단위</label><output aria-live="polite">{formatPickerTime(value)}{value===1440?' · 당일 종료':''}</output></fieldset>;
}
