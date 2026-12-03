"use client";
import {useEffect,useRef} from 'react';
import Link from 'next/link';
import {ArrowUpRight,ChevronLeft,ChevronRight} from 'lucide-react';
import {heroMessages,heroMoments} from '@/data/agency-content';
import {useAgencyMotion} from './use-agency-motion';
import {MemberMenu} from './member-menu';
import {PublicCategories} from '../public-categories';
import {BrandWordmark} from '../brand-wordmark';
import {DaylightMark} from './daylight-mark';
import {CityLine} from './city-line';
import {HomeServices} from './home-services';
import {HomeProof} from './home-proof';
import {HomeTechnology} from './home-technology';
import {HomeDiagnosis} from './home-diagnosis';
import './agency.css';
import './home.css';

function StoryTitle({lines,id,heading}:{lines:readonly string[];id:string;heading:boolean}){
  const Tag=heading?'h1':'p';
  return <Tag id={id} className="kn-hero-title">
    {lines.map((line,index)=><span className="kn-hero-mask" key={line}>{index>0&&' '}<span className="kn-hero-line" style={{'--line':index} as React.CSSProperties}>{line}</span></span>)}
  </Tag>;
}

/**
 * A few warm points of light for the night scenes, placed clear of the copy and the
 * header. Positions are percentages of the stage; size in px; only some twinkle.
 */
const stars=[
  {x:8,y:18,size:2.2,glow:.9,tone:'gold'},
  {x:24,y:14,size:1.4,glow:.6,tone:'amber',twinkle:7},
  {x:37,y:26,size:1.6,glow:.7,tone:'pale'},
  {x:46,y:12,size:2.4,glow:.85,tone:'gold',twinkle:9},
  {x:58,y:22,size:1.3,glow:.55,tone:'amber'},
  {x:66,y:34,size:1.8,glow:.7,tone:'pale',twinkle:11},
  {x:78,y:15,size:2.1,glow:.8,tone:'gold'},
  {x:89,y:28,size:1.4,glow:.6,tone:'amber',twinkle:8},
  {x:94,y:12,size:1.2,glow:.5,tone:'pale'},
  {x:30,y:44,size:1.2,glow:.45,tone:'gold'},
] as const;

/** The copy sits on the side of the screen the light has not reached. */
const sides=['end','start','start','start'] as const;

/**
 * Keeps the fixed masthead readable over whichever section is under it. Inside the hero
 * it takes the time of day; elsewhere it follows the section's data-tone.
 */
function useMastheadTone(){
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    const sections=[...el.querySelectorAll<HTMLElement>('[data-tone]')];
    let frame=0;
    const update=()=>{
      frame=0;
      const probe=40;
      const under=sections.find(section=>{const box=section.getBoundingClientRect();return box.top<=probe&&box.bottom>probe;});
      const tone=under?.dataset.tone??'hero';
      if(el.dataset.masthead!==tone)el.dataset.masthead=tone;
    };
    const request=()=>{if(!frame)frame=requestAnimationFrame(update);};
    update();
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',request);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('scroll',request);window.removeEventListener('resize',request);};
  },[]);
  return root;
}

/** Marks [data-reveal] elements once they come into view; CSS decides what that looks like. */
function useReveal(root:React.RefObject<HTMLDivElement|null>){
  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    el.dataset.revealReady='';
    const targets=[...el.querySelectorAll<HTMLElement>('[data-reveal]')];
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){(entry.target as HTMLElement).dataset.shown='';observer.unobserve(entry.target);}
    },{rootMargin:'0px 0px -12% 0px'});
    targets.forEach(target=>observer.observe(target));
    return ()=>observer.disconnect();
  },[root]);
}

export function AgencyHome(){
  const {hero,stage,hours,minutes,message,scene,quiet,upcoming,step,lastScene}=useAgencyMotion();
  const root=useMastheadTone();
  useReveal(root);
  const position=(index:number)=>index<message?'before':index>message?'after':quiet?(upcoming?'after':'before'):'active';
  return <div className="kn-home" data-kn-home="" id="top" ref={root}>
    <a className="kn-skip" href="#main-content">본문으로 건너뛰기</a>
    <header className="kn-masthead">
      <Link href="/" className="kn-masthead-mark" aria-label="키츠노드 홈" onClick={()=>window.scrollTo({top:0})}><BrandWordmark/></Link>
      <PublicCategories/>
      <div className="kn-masthead-member"><MemberMenu/></div>
    </header>
    <main className="kn-home-main" id="main-content" tabIndex={-1}>
      <section className="kn-hero" ref={hero} aria-label="24시간, 브랜드가 발견되는 시간">
        <div className="kn-hero-stage" ref={stage} data-scene={scene}>
          <div className="kn-hero-sky" aria-hidden="true"><i className="kn-hero-glow"/></div>
          <div className="kn-hero-stars" aria-hidden="true">
            {stars.map((star,index)=><i key={index} data-tone={star.tone} data-twinkle={'twinkle' in star?'':undefined}
              style={{left:star.x+'%',top:star.y+'%','--star-size':star.size+'px','--star-glow':star.glow,'--star-period':('twinkle' in star?star.twinkle:0)+'s','--star-delay':-(index*1.7)+'s'} as React.CSSProperties}/>)}
          </div>
          <DaylightMark/>
          <canvas className="kn-sphere" aria-hidden="true"/>
          <CityLine/>
          <i className="kn-hero-grain" aria-hidden="true"/>
          {/* A staged clock: it reads the scroll position, not the time where the visitor is. */}
          <div className="kn-clock" aria-hidden="true">
            <span className="kn-clock-digits"><span ref={hours}>00</span><span className="kn-clock-colon">:</span><span ref={minutes}>00</span></span>
            <span className="kn-clock-day"><i/></span>
          </div>
          <div className="kn-hero-copy">
            {heroMessages.map((item,index)=>(
              <section key={item.id} className="kn-hero-scene" data-side={sides[index]} data-pos={position(index)} data-active={position(index)==='active'} inert={position(index)!=='active'} aria-labelledby={`kn-hero-title-${index}`}>
                <StoryTitle id={`kn-hero-title-${index}`} lines={item.lines} heading={'heading' in item}/>
                {'note' in item&&<p className="kn-hero-note">{item.note.split('\n').map(line=><span key={line}>{line}</span>)}</p>}
                {'cta' in item&&<a href={item.cta.href} className="kn-hero-cta">{item.cta.label}<ArrowUpRight size={20} aria-hidden="true"/></a>}
              </section>
            ))}
          </div>
          <nav className="kn-hero-time" aria-label="시간대 이동">
            <span className="kn-hero-moment" aria-live="off">{heroMoments[scene]}</span>
            <div className="kn-hero-controls">
              <button type="button" onClick={()=>step(-1)} aria-disabled={scene===0} aria-label="이전 시간대"><ChevronLeft size={20} aria-hidden="true"/></button>
              <button type="button" onClick={()=>step(1)} aria-disabled={scene===lastScene} aria-label="다음 시간대"><ChevronRight size={20} aria-hidden="true"/></button>
            </div>
          </nav>
        </div>
      </section>
      <HomeServices/>
      <HomeProof/>
      <HomeTechnology/>
      <HomeDiagnosis/>
    </main>
  </div>;
}
