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

/**
 * A few warm points of light for the night and dawn scenes, placed clear of the copy and
 * the header. Positions are percentages of the stage; size in px; only some twinkle.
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
  {x:84,y:90,size:1.5,glow:.55,tone:'pale',twinkle:10},
  {x:12,y:72,size:1.3,glow:.5,tone:'amber'},
] as const;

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
          <div className="kn-hero-stars" aria-hidden="true">
            {stars.map((star,index)=><i key={index} data-tone={star.tone} data-twinkle={'twinkle' in star?'':undefined}
              style={{left:star.x+'%',top:star.y+'%','--star-size':star.size+'px','--star-glow':star.glow,'--star-period':('twinkle' in star?star.twinkle:0)+'s','--star-delay':-(index*1.7)+'s'} as React.CSSProperties}/>)}
          </div>
          <DaylightMark/>
          <canvas className="kn-sphere" aria-hidden="true"/>
          <i className="kn-hero-grain" aria-hidden="true"/>
          <div className="kn-hero-copy">
            {scenes.map(({lines,description,side},index)=>(
              <section key={lines[0]} className="kn-hero-scene" data-side={side} data-pos={position(index)} data-active={shown===index} inert={shown!==index} aria-labelledby={`kn-hero-title-${index}`}>
                <StoryTitle id={`kn-hero-title-${index}`} lines={lines} first={index===0}/>
                {description && <p className="kn-hero-note">{description}</p>}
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
