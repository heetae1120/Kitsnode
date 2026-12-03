"use client";
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {proof} from '@/data/agency-content';

const base=process.env.NEXT_PUBLIC_BASE_PATH||'';
const easeOut=(t:number)=>1-Math.pow(1-t,3.2);

/**
 * 0원 → 130억원. The figure counts up once, the first time it comes into view, while a
 * rule marks off the four years. There is no yearly breakdown: the rule measures time
 * only, never sales. With reduced motion the final figure is shown at once.
 */
export function HomeProof(){
  const root=useRef<HTMLElement>(null);
  // The final figure is in the markup, so the page reads correctly before scripts run.
  const [value,setValue]=useState<number>(proof.to.value);
  const [started,setStarted]=useState(false);

  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame=0;
    if(!reduced)setValue(0);
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      setStarted(true);
      if(reduced){setValue(proof.to.value);return;}
      const start=performance.now(),duration=2200;
      const tick=(now:number)=>{
        const t=Math.min(1,(now-start)/duration);
        setValue(Math.round(easeOut(t)*proof.to.value));
        if(t<1)frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
    },{threshold:.45});
    observer.observe(el.querySelector('.kn-proof-figure')??el);
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[]);

  return <section className="kn-proof" ref={root} id="proof" data-tone="dark" data-started={started?'':undefined} aria-labelledby="kn-proof-title">
    <div className="kn-wrap">
      <h2 id="kn-proof-title" className="kn-proof-title">{proof.title.map(line=><span key={line}>{line}</span>)}</h2>
      <p className="kn-proof-figure" aria-label={`${proof.from}에서 연매출 ${proof.to.value}${proof.to.unit}까지`}>
        <span className="kn-proof-from" aria-hidden="true">{proof.from}</span>
        <span className="kn-proof-arrow" aria-hidden="true"/>
        <span className="kn-proof-to" aria-hidden="true"><b>{value}</b><small>{proof.to.unit}</small></span>
      </p>
      <p className="kn-proof-basis">{proof.basis}</p>
      <ol className="kn-proof-years" aria-label={`${proof.years}년`}>
        {Array.from({length:proof.years},(_,i)=><li key={i} style={{'--year':i} as React.CSSProperties}><span>{i+1}년</span></li>)}
      </ol>
      <div className="kn-proof-story">
        <figure className="kn-proof-image">
          <img src={base+proof.image} alt={proof.imageAlt} loading="lazy" decoding="async"/>
        </figure>
        <div className="kn-proof-copy">
          <p className="kn-proof-body">{proof.body.map(line=><span key={line}>{line}</span>)}</p>
          <p className="kn-proof-close">{proof.close.map(line=><span key={line}>{line}</span>)}</p>
          <a className="kn-link" href={proof.store.href} target="_blank" rel="noreferrer">{proof.store.label}<ArrowUpRight size={18} aria-hidden="true"/></a>
        </div>
      </div>
    </div>
  </section>;
}
