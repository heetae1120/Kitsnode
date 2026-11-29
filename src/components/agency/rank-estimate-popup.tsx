'use client';

import {useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import {ArrowUpRight, X} from 'lucide-react';

const shownKey='kits-rank-estimate-popup-v1';

/** A non-modal announcement: it never traps focus and can be reopened. */
export function RankEstimatePopup({scene=0}:{scene?:number}){
 const [open,setOpen]=useState(false);
 const launcher=useRef<HTMLButtonElement>(null),closeButton=useRef<HTMLButtonElement>(null);
 const focusAfterClose=useRef(false),focusAfterOpen=useRef(false);
 useEffect(()=>{
  try{
   if(sessionStorage.getItem(shownKey)!=='1'){
    sessionStorage.setItem(shownKey,'1');
    setOpen(true);
   }
  }catch{/* The explicit launcher still works when storage is unavailable. */}
 },[]);
 useEffect(()=>{
  if(open&&focusAfterOpen.current){focusAfterOpen.current=false;closeButton.current?.focus();}
  if(!open&&focusAfterClose.current){focusAfterClose.current=false;launcher.current?.focus();}
 },[open]);
 const close=()=>{focusAfterClose.current=true;setOpen(false);};
 return <div className="kn-rank-entry" data-open={open} data-side={scene>=2?'right':'left'}>
  {open?<section className="kn-rank-popup" aria-labelledby="kn-rank-popup-title" aria-describedby="kn-rank-popup-copy" onKeyDown={e=>{if(e.key==='Escape')close();}}>
   <div className="kn-rank-popup__top"><span className="kn-rank-popup__tag">광고 도구</span><button ref={closeButton} type="button" className="kn-rank-popup__close" aria-label="예상 입찰가 안내 닫기" onClick={close}><X size={18} aria-hidden="true"/></button></div>
   <h2 id="kn-rank-popup-title">목표 순위 예상 입찰가</h2>
   <p id="kn-rank-popup-copy">연결한 쇼핑 상품의 PC·모바일 예상 입찰가를 조회해 보세요.</p>
   <p className="kn-rank-popup__note">조회 전용이며 실제 순위는 보장되지 않습니다.</p>
   <Link href="/store/ads/rank-estimate/" className="kn-rank-popup__link">예상 입찰가 조회 <ArrowUpRight size={17} aria-hidden="true"/></Link>
  </section>:<button ref={launcher} type="button" className="kn-rank-popup__launcher" onClick={()=>{focusAfterOpen.current=true;setOpen(true);}}>예상 입찰가 조회 <ArrowUpRight size={16} aria-hidden="true"/></button>}
 </div>;
}
