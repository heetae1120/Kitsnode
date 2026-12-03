"use client";
import {useEffect,useRef,useState} from 'react';
import {growth} from '@/data/agency-content';

/**
 * 0원 → 130억원 over four years, drawn as one rising orange line across the width of the
 * screen. It plays once, the first time the section is in view: 0원 appears at the lower
 * left, the line draws towards the upper right, the figure counts up with the line, and
 * 130억원 settles at the line's end. The curve is a drawing, not data: there are no points
 * on it between the start and the end, and the year marks measure time only.
 */
// The curve in a 1000 × 600 box. It is redrawn in the drawing's real pixel size, so the
// line keeps its weight at any width and pathLength stays exact for the draw-in.
const CURVE:[string,number[]][]=[['M',[40,560]],['C',[300,556,520,528,660,420]],['S',[860,150,948,72]]];
const curve=(w:number,h:number)=>CURVE.map(([c,n])=>c+n.map((v,i)=>(i%2?v*h/600:v*w/1000).toFixed(1)).join(' ')).join(' ');
const END={x:94.8,y:12};       // % of the drawing, where the line arrives
const START={x:4,y:93.3};
const DURATION=3000;
const easeInOut=(t:number)=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const clamp01=(t:number)=>Math.min(1,Math.max(0,t));

export function HomeGrowth(){
  const root=useRef<HTMLElement>(null);
  const [progress,setProgress]=useState(1);   // final frame in the markup, before scripts
  const [phase,setPhase]=useState<'idle'|'playing'|'done'>('done');
  const drawing=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState({w:1000,h:600});

  useEffect(()=>{
    const el=drawing.current;
    if(!el)return;
    const measure=()=>setSize({w:Math.max(1,el.clientWidth),h:Math.max(1,el.clientHeight)});
    measure();
    const observer=new ResizeObserver(measure);observer.observe(el);
    return ()=>observer.disconnect();
  },[]);

  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    setProgress(0);setPhase('idle');
    let frame=0;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      setPhase('playing');
      const start=performance.now();
      const tick=(now:number)=>{
        const t=clamp01((now-start)/DURATION);
        setProgress(t);
        if(t<1)frame=requestAnimationFrame(tick);else setPhase('done');
      };
      frame=requestAnimationFrame(tick);
    },{threshold:.6});
    observer.observe(el.querySelector('.kn-growth-drawing')??el);
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[]);

  // 0원 first (0–10%), then the line and the count together (10–85%), then the landing.
  const line=easeInOut(clamp01((progress-.1)/.75));
  const value=Math.round(line*growth.to.value);
  const landed=progress>=.86;

  return <section className="kn-growth" ref={root} id="growth" data-tone="dark" data-phase={phase} data-landed={landed?'':undefined} aria-labelledby="kn-growth-title">
    <div className="kn-wrap kn-growth-head">
      <h2 id="kn-growth-title" className="kn-growth-title">{growth.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
      <p className="kn-growth-lede" data-reveal="">{growth.lede.map(line=><span key={line}>{line}</span>)}</p>
    </div>
    <div className="kn-growth-stage">
      <p className="kn-growth-figure" aria-label={`${growth.from}에서 연매출 ${growth.to.value}${growth.to.unit}까지, 4년. ${growth.basis.replace('*','')}`}>
        <span className="kn-growth-value" aria-hidden="true"><b>{value}</b><small>{growth.to.unit}</small></span>
        <span className="kn-growth-basis" aria-hidden="true">{growth.basis}</span>
      </p>
      <div className="kn-growth-drawing" ref={drawing} aria-hidden="true">
        <svg viewBox={`0 0 ${size.w} ${size.h}`} focusable="false">
          <line className="kn-growth-base" x1="0" x2={size.w} y1={size.h*.933} y2={size.h*.933}/>
          {Array.from({length:growth.years},(_,k)=>{
            const x=(40+(908*(k+1))/growth.years)*size.w/1000;
            return <line key={k} className="kn-growth-year" data-on={line>=(k+1)/growth.years-.02?'':undefined} x1={x} x2={x} y1={size.h*.066} y2={size.h*.933}/>;
          })}
          <path className="kn-growth-shadow" d={curve(size.w,size.h)} pathLength={1} style={{strokeDashoffset:1-line}}/>
          <path className="kn-growth-line" d={curve(size.w,size.h)} pathLength={1} style={{strokeDashoffset:1-line}}/>
        </svg>
        <span className="kn-growth-node is-start" style={{left:START.x+'%',top:START.y+'%'}}/>
        <span className="kn-growth-node is-end" style={{left:END.x+'%',top:END.y+'%'}}/>
        <span className="kn-growth-from" style={{left:START.x+'%',top:START.y+'%'}}>{growth.from}</span>
        <ol className="kn-growth-years">
          {Array.from({length:growth.years},(_,k)=><li key={k} style={{left:`${(40+(908*(k+1))/growth.years)/10}%`}} data-on={line>=(k+1)/growth.years-.02?'':undefined}>YEAR {k+1}</li>)}
        </ol>
      </div>
      <div className="kn-wrap kn-growth-foot">
        <span className="kn-growth-span" lang="en">{growth.span}</span>
        <span className="kn-growth-note">{growth.note}</span>
      </div>
    </div>
  </section>;
}
