import {createPortal} from 'react-dom';
import {useEffect,useId,useRef,type ReactNode} from 'react';

export function AdvertisingSettingsDialog({title,busy,onCancel,children}:{title:string;busy:boolean;onCancel:()=>void;children:ReactNode}){
 const dialog=useRef<HTMLDialogElement>(null),heading=useRef<HTMLHeadingElement>(null),titleId=useId();
 useEffect(()=>{
  const node=dialog.current,previous=document.activeElement;
  if(!node)return;
  node.showModal();heading.current?.focus();
  return()=>{node.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});};
 },[]);
 return createPortal(<dialog ref={dialog} className="advertising-settings-dialog advertising-setup-flow" aria-labelledby={titleId} aria-busy={busy} onCancel={event=>{event.preventDefault();if(!busy)onCancel();}}>
  <header className="settings-dialog-heading"><div><h3 ref={heading} id={titleId} tabIndex={-1}>{title}</h3><p>설정을 저장한 뒤 본 화면에서 요약을 확인하고 운영을 시작하세요.</p></div><button type="button" disabled={busy} onClick={onCancel}>취소</button></header>
  {children}
 </dialog>,document.body);
}
