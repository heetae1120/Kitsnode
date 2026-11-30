"use client";
import Link from 'next/link';
import {ArrowUpRight,ChevronLeft,ChevronRight} from 'lucide-react';
import {agencyContent as content} from '@/data/agency-content';
import {useAgencyMotion} from './use-agency-motion';
import {MemberMenu} from './member-menu';
import {PublicCategories} from '../public-categories';
import {BrandWordmark} from '../brand-wordmark';
import {DaylightMark} from './daylight-mark';
import './agency.css';

function StoryTitle({lines,id,first=false}:{lines:readonly string[];id:string;first?:boolean}){
  const Heading=first?'h1':'h2';
  return <Heading id={id} className="kn-hero-title">
    {lines.map((line,index)=><span className="kn-hero-mask" key={line}>{index>0&&' '}<span className="kn-hero-line" style={{'--line':index} as React.CSSProperties}>{line}</span></span>)}
  </Heading>;
}

// The copy sits on the side of the screen the light has not reached yet.
const scenes=[
  {...content.opening,side:'end'},
  {...content.precision,side:'end'},
  {...content.expansion,side:'start'},
] as const;

export function AgencyHome(){
  const {hero,stage,scene,quiet,upcoming,direction,showScene,step,lastScene}=useAgencyMotion();
  const shown=quiet?-1:scene;
  // Copy already passed waits above the stage, copy still to come waits below it.
  const position=(index:number)=>index===shown?'active':index<scene||(index===scene&&!upcoming)?'before':'after';
  return <div className="kn-home" data-kn-home="" id="top">
    <a className="kn-skip" href="#main-content">본문으로 건너뛰기</a>
    <header className="kn-masthead" data-scene={scene}>
      <Link href="/" className="kn-masthead-mark" aria-label="키츠노드 홈" onClick={()=>showScene(0)}><BrandWordmark/></Link>
      <PublicCategories/>
      <div className="kn-masthead-member"><MemberMenu/></div>
    </header>
    <main className="kn-home-main" id="main-content" tabIndex={-1}>
      <section className="kn-hero" ref={hero} aria-label="키츠노드의 접근 방식">
        <div className="kn-hero-stage" ref={stage} data-scene={scene} data-direction={direction}>
          <div className="kn-hero-sky" aria-hidden="true"><i className="kn-hero-glow"/></div>
          <DaylightMark/>
          <canvas className="kn-sphere" aria-hidden="true"/>
          <i className="kn-hero-grain" aria-hidden="true"/>
          <div className="kn-hero-copy">
            {scenes.map(({lines,description,side},index)=>(
              <section key={lines[0]} className="kn-hero-scene" data-side={side} data-pos={position(index)} data-active={shown===index} inert={shown!==index} aria-labelledby={`kn-hero-title-${index}`}>
                <StoryTitle id={`kn-hero-title-${index}`} lines={lines} first={index===0}/>
                <p className="kn-hero-note">{description}</p>
              </section>
            ))}
            <section className="kn-hero-scene kn-hero-answer" data-side="start" id="diagnosis" data-pos={position(3)} data-active={shown===3} inert={shown!==3} aria-labelledby="kn-hero-answer-title">
              <StoryTitle id="kn-hero-answer-title" lines={content.closing.lines}/>
              <p className="kn-hero-note">{content.closing.description}</p>
              <Link href={content.heroCta.href} className="kn-hero-cta">
                {content.heroCta.label}<ArrowUpRight size={20} aria-hidden="true"/>
              </Link>
            </section>
          </div>
          <nav className="kn-hero-time" aria-label="히어로 장면 이동">
            <div className="kn-hero-controls">
              <button type="button" onClick={()=>step(-1)} aria-disabled={scene===0} aria-label="이전 장면"><ChevronLeft size={20} aria-hidden="true"/></button>
              <button type="button" onClick={()=>step(1)} aria-disabled={scene===lastScene} aria-label="다음 장면"><ChevronRight size={20} aria-hidden="true"/></button>
            </div>
          </nav>
        </div>
      </section>
    </main>
  </div>;
}
