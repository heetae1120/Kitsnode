"use client";
import {useEffect,useRef} from 'react';
import Link from 'next/link';
import {heroHeading,heroMessages} from '@/data/agency-content';
import {useAgencyMotion} from './use-agency-motion';
import {MemberMenu} from './member-menu';
import {PublicCategories} from '../public-categories';
import {BrandWordmark} from '../brand-wordmark';
import {HomeServices} from './home-services';
import {HomeGrowth} from './home-growth';
import {HomeCaseStudy} from './home-case-study';
import {HomeTechnology} from './home-technology';
import {HomeDiagnosis} from './home-diagnosis';
import './agency.css';
import './home.css';

function StoryTitle({lines,id}:{lines:readonly string[];id:string}){
  return <p id={id} className="kn-hero-title">
    {lines.map((line,index)=><span className="kn-hero-mask" key={line}>{index>0&&' '}<span className="kn-hero-line" style={{'--line':index} as React.CSSProperties}>{line}</span></span>)}
  </p>;
}

const base=process.env.NEXT_PUBLIC_BASE_PATH||'';
/** One lighting plate per scene, made with Higgsfield: light only, no objects, no text. */
const plates=['2000','0200','0900'] as const;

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
  const {hero,stage,scene,showScene}=useAgencyMotion();
  const root=useMastheadTone();
  useReveal(root);
  // Copy already passed waits above its mask, copy still to come below it.
  const position=(index:number)=>index<scene?'before':index>scene?'after':'active';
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
          {/* Layers 2 and 3: each hour's ambient light, then the directional key light that
              reaches the type. Each plate is a background over a CSS rendering of the same
              light, which is what remains if the image fails to load. */}
          <div className="kn-light" aria-hidden="true">
            {plates.map((plate,index)=><div key={plate} className="kn-light-plate" data-at={index} data-pos={position(index)}>
              <i className="kn-light-img" style={{'--kn-plate':`url(${base}/hero-light/light-${plate}.webp)`,'--kn-plate-sm':`url(${base}/hero-light/light-${plate}-sm.webp)`} as React.CSSProperties}/>
            </div>)}
            <i className="kn-light-key"/>
            <i className="kn-light-shade"/>
            <i className="kn-light-scrim"/>
          </div>
          <i className="kn-hero-grain" aria-hidden="true"/>
          {/* A staged time: the scene's hour, not the time where the visitor is. */}
          <p className="kn-clock" aria-hidden="true">
            {heroMessages.map((item,index)=><span key={item.id} className="kn-clock-time" data-pos={position(index)}>{item.time}</span>)}
          </p>
          <h1 className="kn-sr">{heroHeading}</h1>
          <div className="kn-hero-copy">
            {heroMessages.map((item,index)=>(
              <section key={item.id} className="kn-hero-scene" data-at={index} data-pos={position(index)} data-active={position(index)==='active'} inert={position(index)!=='active'} aria-labelledby={`kn-hero-title-${index}`}>
                <StoryTitle id={`kn-hero-title-${index}`} lines={item.lines}/>
              </section>
            ))}
          </div>
          <nav className="kn-hero-progress" aria-label="시간대 이동">
            <span className="kn-sr" aria-live="polite">현재 시간대: {heroMessages[scene].time} {heroMessages[scene].moment}</span>
            <ol>
              {heroMessages.map((item,index)=><li key={item.id}>
                <button type="button" onClick={()=>showScene(index)} aria-current={index===scene?'step':undefined} aria-label={`${item.time} ${item.moment}`}><i/></button>
              </li>)}
            </ol>
          </nav>
        </div>
      </section>
      <HomeServices/>
      <HomeGrowth/>
      <HomeCaseStudy/>
      <HomeTechnology/>
      <HomeDiagnosis/>
    </main>
  </div>;
}
