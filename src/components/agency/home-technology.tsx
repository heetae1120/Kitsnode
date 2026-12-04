"use client";
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {ArrowUpRight,Plus,X} from 'lucide-react';
import {technology} from '@/data/agency-content';
import {serviceImages} from './tech-card-images';

/**
 * The advertising and analysis services as four still cards, one row on wide screens.
 * Hovering a card only enlarges its image, inside the image frame. A card opens a short
 * detail dialog: the same image, the existing description and the existing link into the
 * service. The dialog closes with its button, Escape or a click outside; while it is open
 * the page does not scroll, and afterwards it is exactly where it was, with focus back on
 * the card.
 */
export function HomeTechnology(){
  const cards=technology.cards;
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  const [open,setOpen]=useState<number|null>(null);

  function show(index:number,button:HTMLButtonElement){
    opener.current=button;
    setOpen(index);
  }
  useEffect(()=>{
    const el=dialog.current;
    if(!el||open===null)return;
    const root=document.documentElement;
    const previous=root.style.overflow;
    root.style.overflow='hidden';
    if(!el.open)el.showModal();
    return ()=>{root.style.overflow=previous;};
  },[open]);
  function onClose(){
    setOpen(null);
    opener.current?.focus({preventScroll:true});
  }

  const card=open===null?null:cards[open];
  const Image=card?serviceImages[card.id]:null;
  return <section className="kn-tech" id="technology" data-tone="dark" aria-labelledby="kn-tech-title">
    <div className="kn-wrap">
      <header className="kn-tech-head">
        <h2 id="kn-tech-title" className="kn-tech-title">{technology.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
        <p className="kn-tech-lede" data-reveal="">{technology.lede.map(line=><span key={line}>{line}</span>)}</p>
      </header>
      <ul className="kn-svc-grid">
        {cards.map((item,index)=>{
          const Picture=serviceImages[item.id];
          return <li key={item.id}>
            <button type="button" className="kn-svc-card" aria-haspopup="dialog" onClick={event=>show(index,event.currentTarget)}>
              <span className="kn-svc-image"><span className="kn-svc-zoom"><Picture/></span></span>
              <span className="kn-svc-meta"><span className="kn-svc-index">{item.index}</span><span className="kn-svc-name" lang="en">{item.name}</span><Plus className="kn-svc-plus" size={16} aria-hidden="true"/></span>
              <span className="kn-svc-title">{item.title.map(line=><span key={line}>{line}</span>)}</span>
            </button>
          </li>;
        })}
      </ul>
      <p className="kn-tech-example">{technology.example}</p>
    </div>

    <dialog ref={dialog} className="kn-svc-dialog" aria-labelledby="kn-svc-dialog-title" onClose={onClose}
      onClick={event=>{if(event.target===event.currentTarget)dialog.current?.close();}}>
      {card&&Image&&<div className="kn-svc-sheet">
        <button type="button" className="kn-svc-close" onClick={()=>dialog.current?.close()} aria-label="닫기"><X size={22} aria-hidden="true"/></button>
        <div className="kn-svc-figure"><Image/></div>
        <div className="kn-svc-body">
          <p className="kn-svc-dialog-name" lang="en"><span>{card.index}</span>{card.name}</p>
          <h3 id="kn-svc-dialog-title">{card.title.map(line=><span key={line}>{line}</span>)}</h3>
          <p className="kn-svc-text">{card.body}</p>
          {'link' in card&&<Link className="kn-svc-link" href={card.link.href}>{card.link.label}<ArrowUpRight size={18} aria-hidden="true"/></Link>}
          <p className="kn-svc-example">{technology.example}</p>
        </div>
      </div>}
    </dialog>
  </section>;
}
