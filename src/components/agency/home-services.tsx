"use client";
import {useEffect,useRef,useState} from 'react';
import {services} from '@/data/agency-content';

const base=process.env.NEXT_PUBLIC_BASE_PATH||'';

/**
 * How we work, in three steps (understand the product, read the market, plan the growth),
 * in the gallery carried over from the about page: the same full-bleed photographs, dark
 * scrim and pill selectors. The section's heading
 * lives inside the gallery, not above it: it rises first on the same night ground the hero
 * ends on, and the first photograph opens from below once the gallery has come up the
 * screen. On wide screens the gallery is then pinned and each discipline takes over as its
 * part of the scroll is reached; the pills scroll to that part. On phones the heading leads
 * and the three disciplines are stacked, each with its own photograph.
 */
export function HomeServices(){
  const track=useRef<HTMLDivElement>(null);
  const [current,setCurrent]=useState(0);
  const [entered,setEntered]=useState(false);
  const count=services.items.length;

  useEffect(()=>{
    const el=track.current;
    if(!el)return;
    let frame=0;
    const update=()=>{
      frame=0;
      const range=Math.max(1,el.offsetHeight-window.innerHeight);
      const progress=Math.min(.999,Math.max(0,-el.getBoundingClientRect().top/range));
      const next=Math.floor(progress*count);
      setCurrent(previous=>previous===next?previous:next);
      // The photographs wait until the gallery has mostly come up, so the heading leads.
      const arrived=el.getBoundingClientRect().top<window.innerHeight*.28;
      setEntered(previous=>previous===arrived?previous:arrived);
    };
    const request=()=>{if(!frame)frame=requestAnimationFrame(update);};
    update();
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',request);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('scroll',request);window.removeEventListener('resize',request);};
  },[count]);

  function show(index:number){
    const el=track.current;
    if(!el)return;
    const range=el.offsetHeight-window.innerHeight;
    const top=el.getBoundingClientRect().top+window.scrollY+range*(index+.5)/count;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({top:Math.round(top),behavior:reduced?'instant':'smooth'});
  }

  return <section className="kn-services" id="what-we-do" data-tone="dark" aria-labelledby="kn-services-title">
    <div className="kn-services-track" ref={track} style={{'--count':count} as React.CSSProperties}>
      <div className="kn-services-stage" data-entered={entered?'':undefined}>
        <header className="kn-services-head">
          <h2 id="kn-services-title">{services.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
          <p className="kn-services-lede" data-reveal="">{services.lede.map(line=><span key={line}>{line}</span>)}</p>
        </header>
        {services.items.map((item,index)=><article key={item.label} id={'kn-service-'+index} className="kn-service" data-active={current===index} data-pos={index<current?'before':index>current?'after':'active'} aria-labelledby={'kn-service-title-'+index}>
          <div className="kn-service-media">
            <img src={base+item.image} alt="" loading="lazy" decoding="async" style={{objectPosition:item.position}}/>
          </div>
          <div className="kn-service-copy">
            <span className="kn-service-label">{String(index+1).padStart(2,'0')} · {item.label}</span>
            <h3 id={'kn-service-title-'+index}>{item.title.map((line,n)=><span className="kn-mask" key={line}><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h3>
            <p>{item.description}</p>
          </div>
        </article>)}
        <div className="kn-services-controls" role="group" aria-label="분석 단계 선택">
          {services.items.map((item,index)=><button key={item.label} type="button" className="kn-discipline" aria-controls={'kn-service-'+index} aria-pressed={current===index} onClick={()=>show(index)}>
            <span className="kn-discipline-index" aria-hidden="true">0{index+1}</span>{item.label}
          </button>)}
        </div>
      </div>
    </div>
  </section>;
}
