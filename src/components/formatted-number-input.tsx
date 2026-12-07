"use client";
import {useState,type InputHTMLAttributes} from 'react';
import {formatNumericInput,normalizeNumericInput} from '@/lib/numeric-input';
type Props=Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'> & {value:string;onValueChange:(value:string)=>void};
export function FormattedNumberInput({value,onValueChange,...props}:Props){
 const [editing,setEditing]=useState(false);
 // Format only after the edit is committed. The only deferred write re-selects a value the browser had fully selected.
 return <input {...props} type="text" inputMode={props.inputMode??"decimal"} value={editing?value:formatNumericInput(value)} onFocus={event=>{
  // Focusing swaps the formatted text for the raw digits, which drops a select-all the browser applied
  // (keyboard Tab into a filled field). Restore it after the swap so typing replaces the value instead of appending.
  const el=event.currentTarget;
  if(el.value&&el.selectionStart===0&&el.selectionEnd===el.value.length)requestAnimationFrame(()=>{if(document.activeElement===el)el.select();});
  setEditing(true);props.onFocus?.(event);
 }} onBlur={event=>{setEditing(false);props.onBlur?.(event);}} onChange={event=>{
  const raw=normalizeNumericInput(event.currentTarget.value);if(raw!==null)onValueChange(raw);
 }}/>;
}
