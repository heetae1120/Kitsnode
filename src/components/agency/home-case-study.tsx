"use client";
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {customerProof} from '@/data/agency-content';
import {CaseStudyDrawing} from './case-study-drawing';

const base=process.env.NEXT_PUBLIC_BASE_PATH||'';
const easeOut=(t:number)=>1-Math.pow(1-t,3.2);

/**
 * Customer proof: the brand-wide review and sales totals beside the product sheet. On
 * first view the sheet draws itself (construction, outlines, the products, the orange
 * orbit and its nodes), then the two totals count up one after the other and the brand
 * store link appears. The drawing drifts a little against the scroll for depth; nothing
 * spins or floats. If an approved product render has been placed in public/, it sits
 * under the drawing's lines in place of the drawn products.
 */
export function HomeCaseStudy({withRender=false}:{withRender?:boolean}){
  const root=useRef<HTMLElement>(null);
  const [counts,setCounts]=useState<number[]>(customerProof.stats.map(stat=>stat.value));
  const [shown,setShown]=useState(false);

  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame=0,timer=0;
    if(!reduced)setCounts(customerProof.stats.map(()=>0));
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      setShown(true);
      if(reduced){setCounts(customerProof.stats.map(stat=>stat.value));return;}
      // The totals start once the drawing has its nodes, the second a beat after the first.
      timer=window.setTimeout(()=>{
        const start=performance.now();
        const tick=(now:number)=>{
          const next=customerProof.stats.map((stat,i)=>Math.round(easeOut(Math.min(1,Math.max(0,(now-start-i*450)/1500)))*stat.value));
          setCounts(next);
          if(now-start<1500+450*(customerProof.stats.length-1))frame=requestAnimationFrame(tick);
        };
        frame=requestAnimationFrame(tick);
      },1900);
    },{threshold:.35});
    observer.observe(el);
    // A slight drift of the drawing against the scroll, for depth.
    let raf=0;
    const drift=()=>{raf=0;const box=el.getBoundingClientRect();const p=(box.top+box.height/2-window.innerHeight/2)/window.innerHeight;el.style.setProperty('--kn-cs-drift',Math.max(-1,Math.min(1,p)).toFixed(3));};
    const request=()=>{if(!raf)raf=requestAnimationFrame(drift);};
    if(!reduced){drift();window.addEventListener('scroll',request,{passive:true});}
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);cancelAnimationFrame(raf);window.clearTimeout(timer);window.removeEventListener('scroll',request);};
  },[]);

  return <section className="kn-cs" ref={root} id="proof" data-tone="dark" data-shown={shown?'':undefined} aria-labelledby="kn-cs-title">
    <div className="kn-cs-grid">
      <div className="kn-cs-copy">
        <h2 id="kn-cs-title" className="kn-cs-title">{customerProof.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
        <dl className="kn-cs-stats">
          {customerProof.stats.map((stat,i)=><div key={stat.id} className="kn-cs-stat">
            <dt>{'source' in stat&&<span className="kn-cs-source">{stat.source}</span>}{stat.label}</dt>
            <dd aria-label={`${stat.value}${stat.unit}`}><b aria-hidden="true">{counts[i]}</b><small aria-hidden="true">{stat.unit}</small></dd>
          </div>)}
        </dl>
        <p className="kn-cs-scope">{customerProof.scope}</p>
        <p className="kn-cs-lede">{customerProof.lede.map(line=><span key={line}>{line}</span>)}</p>
        <a className="kn-cs-cta" href={customerProof.store.href} target="_blank" rel="noreferrer">{customerProof.store.label}<ArrowUpRight size={20} aria-hidden="true"/></a>
      </div>
      <figure className="kn-cs-visual">
        {withRender&&<img className="kn-cs-render" src={base+customerProof.render} alt={customerProof.renderAlt} loading="lazy" decoding="async"/>}
        <CaseStudyDrawing withRender={withRender}/>
        <figcaption>{customerProof.visualNote}</figcaption>
      </figure>
    </div>
  </section>;
}
