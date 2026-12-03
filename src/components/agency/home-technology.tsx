"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {ArrowLeft,ArrowRight,ArrowUpRight,Pause,Play} from 'lucide-react';
import {technology} from '@/data/agency-content';
import {cardVisuals} from './tech-card-visuals';

const INTERVAL=4600;
const SWIPE=48;

/**
 * The advertising work as one row of cards that moves one card at a time. The row repeats
 * three times so it can loop without an end: whenever it settles outside the middle copy
 * it jumps, without animation, to the same card in the middle copy.
 *
 * - Autoplay every 4.6s; paused while the pointer is over the row, while anything in it
 *   has focus, while it is being dragged, and while it is off screen. A button stops and
 *   restarts it. With reduced motion it starts stopped and moves without animation.
 * - Prev/next buttons, mouse drag and touch swipe move one card.
 * - Only the cards of the middle copy are in the accessibility tree and the tab order.
 */
export function HomeTechnology(){
  const cards=technology.cards,count=cards.length;
  const row=[...cards,...cards,...cards];
  const viewport=useRef<HTMLDivElement>(null);
  const track=useRef<HTMLOListElement>(null);
  const [index,setIndex]=useState<number>(count);
  const [animate,setAnimate]=useState(true);
  const [playing,setPlaying]=useState(true);
  const [held,setHeld]=useState({hover:false,focus:false,drag:false,away:true});
  const [step,setStep]=useState(0);   // card width + gap, in px
  const [drag,setDrag]=useState(0);
  const reduced=useRef(false);

  useEffect(()=>{
    reduced.current=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduced.current){setPlaying(false);setAnimate(false);}
  },[]);

  // Measure one card's step; it changes with the viewport.
  useEffect(()=>{
    const el=track.current;
    if(!el)return;
    const measure=()=>{const [a,b]=el.children;if(a&&b)setStep((b as HTMLElement).offsetLeft-(a as HTMLElement).offsetLeft);};
    measure();
    const observer=new ResizeObserver(measure);observer.observe(el);
    return ()=>observer.disconnect();
  },[]);

  // Autoplay only while the row is on screen.
  useEffect(()=>{
    const el=viewport.current;
    if(!el)return;
    const observer=new IntersectionObserver(([entry])=>setHeld(h=>({...h,away:!entry.isIntersecting})),{threshold:.3});
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);

  const move=useCallback((by:number)=>{setAnimate(!reduced.current);setIndex(i=>i+by);},[]);

  const paused=!playing||held.hover||held.focus||held.drag||held.away;
  useEffect(()=>{
    if(paused)return;
    const timer=window.setInterval(()=>move(1),INTERVAL);
    return ()=>window.clearInterval(timer);
  },[paused,move,index]);

  // After settling outside the middle copy, jump to the same card inside it.
  function settle(){
    if(index<count||index>=count*2){setAnimate(false);setIndex(i=>((i-count)%count+count)%count+count);}
  }
  useEffect(()=>{if(!animate)settle();});// eslint-disable-line react-hooks/exhaustive-deps

  // Drag and swipe: pointer events cover mouse, pen and touch.
  const start=useRef<{x:number;y:number;id:number;moved:boolean}|null>(null);
  function onPointerDown(event:React.PointerEvent){
    if(event.button!==0)return;
    start.current={x:event.clientX,y:event.clientY,id:event.pointerId,moved:false};
  }
  function onPointerMove(event:React.PointerEvent){
    const s=start.current;
    if(!s||s.id!==event.pointerId)return;
    const dx=event.clientX-s.x,dy=event.clientY-s.y;
    if(!s.moved){
      if(Math.abs(dx)<6||Math.abs(dx)<Math.abs(dy))return;
      s.moved=true;setHeld(h=>({...h,drag:true}));setAnimate(false);
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    setDrag(dx);
  }
  function onPointerUp(event:React.PointerEvent){
    const s=start.current;
    start.current=null;
    if(!s||!s.moved)return;
    const dx=event.clientX-s.x;
    setDrag(0);setHeld(h=>({...h,drag:false}));
    const by=dx<=-SWIPE?Math.max(1,Math.round(-dx/Math.max(1,step))):dx>=SWIPE?-Math.max(1,Math.round(dx/Math.max(1,step))):0;
    setAnimate(!reduced.current);
    if(by)setIndex(i=>i+by);
  }
  // A drag must not also follow the link it started on.
  function onClickCapture(event:React.MouseEvent){if(held.drag||Math.abs(drag)>6){event.preventDefault();event.stopPropagation();}}

  const current=((index-count)%count+count)%count;
  return <section className="kn-tech" id="technology" data-tone="dark" aria-labelledby="kn-tech-title" aria-roledescription="carousel">
    <div className="kn-wrap kn-tech-head">
      <div>
        <h2 id="kn-tech-title" className="kn-tech-title">{technology.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
        <p className="kn-tech-lede" data-reveal="">{technology.lede.map(line=><span key={line}>{line}</span>)}</p>
      </div>
      <div className="kn-tech-controls">
        <span className="kn-tech-count" aria-live={paused?'polite':'off'}><b>{String(current+1).padStart(2,'0')}</b> / {String(count).padStart(2,'0')}</span>
        <button type="button" onClick={()=>move(-1)} aria-label="이전 카드"><ArrowLeft size={20} aria-hidden="true"/></button>
        <button type="button" onClick={()=>move(1)} aria-label="다음 카드"><ArrowRight size={20} aria-hidden="true"/></button>
        <button type="button" onClick={()=>setPlaying(p=>!p)} aria-pressed={!playing} aria-label={playing?'자동 넘김 멈춤':'자동 넘김 재생'}>{playing?<Pause size={18} aria-hidden="true"/>:<Play size={18} aria-hidden="true"/>}</button>
      </div>
    </div>
    <div className="kn-tech-viewport" ref={viewport}
      onPointerEnter={event=>{if(event.pointerType==='mouse')setHeld(h=>({...h,hover:true}));}}
      onPointerLeave={()=>setHeld(h=>({...h,hover:false}))}
      onFocus={()=>setHeld(h=>({...h,focus:true}))}
      onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setHeld(h=>({...h,focus:false}));}}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onClickCapture={onClickCapture}>
      <ol className="kn-tech-track" ref={track} data-animate={animate?'':undefined} data-dragging={held.drag?'':undefined}
        style={{transform:`translate3d(${-index*step+drag}px,0,0)`}} onTransitionEnd={event=>{if(event.target===event.currentTarget)settle();}}>
        {row.map((card,i)=>{
          const Visual=cardVisuals[card.id];
          const live=i>=count&&i<count*2;
          return <li key={i} className="kn-tech-card" data-current={i===index?'':undefined} aria-hidden={live?undefined:true} inert={!live}
            aria-roledescription={live?'slide':undefined} aria-label={live?`${i-count+1} / ${count}`:undefined}>
            <div className="kn-tech-visual"><Visual/></div>
            <div className="kn-tech-text">
              <p className="kn-tech-name" lang="en"><span>{card.index}</span>{card.name}</p>
              <h3>{card.title.map(line=><span key={line}>{line}</span>)}</h3>
              <p className="kn-tech-body">{card.body}</p>
              {'link' in card&&<Link className="kn-tech-link" href={card.link.href} draggable={false}>{card.link.label}<ArrowUpRight size={16} aria-hidden="true"/></Link>}
            </div>
          </li>;
        })}
      </ol>
    </div>
    <p className="kn-wrap kn-tech-example">{technology.example}</p>
  </section>;
}
