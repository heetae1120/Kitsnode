"use client";
import {useEffect} from 'react';
import Link from 'next/link';
import {ArrowUpRight,ChevronLeft,ChevronRight} from 'lucide-react';
import {playerStory as copy} from '@/data/player-story-content';
import {usePlayerStory,STORY_SVH,LAST_KEY} from './use-player-story';
import './player-story.css';

function Title({lines,id,first=false}:{lines:readonly string[];id:string;first?:boolean}){
  const Heading=first?'h1':'h2';
  return <Heading id={id} className="kn-ps-title" tabIndex={first?-1:undefined}>
    {lines.map((line,index)=><span className="kn-ps-mask" key={line}>{index>0&&' '}<span className="kn-ps-line" style={{'--line':index} as React.CSSProperties}>{line}</span></span>)}
  </Heading>;
}

const chapters=[
  {key:'limit',...copy.limit},
  {key:'market',...copy.market},
  {key:'continuity',...copy.continuity},
  {key:'density',...copy.density},
] as const;

/**
 * The player page: the second chapter after the home hero. One pinned stage, one dial of
 * the day, six chapters of copy. The diagnosis itself is unchanged and starts from onStart.
 */
export function PlayerStory({onStart}:{onStart:()=>void}){
  const {section,stage,chapter,key,value,quiet,upcoming,webgl,moving,wordQuiet,step}=usePlayerStory();
  useEffect(()=>{document.getElementById('kn-ps-title-0')?.focus({preventScroll:true});},[]);
  const shown=quiet?-1:chapter;
  const position=(index:number)=>index===shown?'active':index<chapter||(index===chapter&&!upcoming)?'before':'after';
  const valuePos=(index:number)=>shown!==4?(chapter<4?'after':'before'):index===value?(wordQuiet?(upcoming?'after':'before'):'active'):index<value?'before':'after';
  return <main className="kn-ps" aria-label="플레이어: 시간의 가치" style={{'--ps-height':STORY_SVH+'svh'} as React.CSSProperties}>
    <section className="kn-ps-story" ref={section}>
      <div className="kn-ps-stage" ref={stage} data-chapter={chapter} data-moving={moving?'':undefined} data-webgl={webgl?'':undefined}>
        <canvas className="kn-ps-canvas" aria-hidden="true"/>
        {!webgl&&<i className="kn-ps-fallback" aria-hidden="true"/>}
        <i className="kn-ps-grain" aria-hidden="true"/>
        <div className="kn-ps-words" aria-hidden="true">
          {copy.value.steps.map(({word},index)=><span className="kn-ps-word-mask" key={word}><span className="kn-ps-word" data-pos={valuePos(index)}>{word}</span></span>)}
        </div>
        <div className="kn-ps-copy">
          {chapters.map(({key,lines,note},index)=>(
            <section key={key} className="kn-ps-scene" data-chapter={key} data-pos={position(index)} data-active={shown===index} aria-labelledby={`kn-ps-title-${index}`}>
              <Title id={`kn-ps-title-${index}`} lines={lines} first={index===0}/>
              {note && <p className="kn-ps-note">{note}</p>}
            </section>
          ))}
          <section className="kn-ps-scene" data-chapter="value" data-pos={position(4)} data-active={shown===4} aria-labelledby="kn-ps-title-4">
            <Title id="kn-ps-title-4" lines={copy.value.lines}/>
            <p className="kn-ps-note">{copy.value.note}</p>
            <ol className="kn-ps-values">
              {copy.value.steps.map(({word,text},index)=><li key={word} data-current={shown===4&&index===value?'':undefined} aria-current={shown===4&&index===value?'step':undefined}>
                <b>{word}</b><span>{text}</span>
              </li>)}
            </ol>
          </section>
          <section className="kn-ps-scene" data-chapter="closing" data-pos={position(5)} data-active={shown===5} inert={shown!==5} aria-labelledby="kn-ps-title-5">
            <Title id="kn-ps-title-5" lines={copy.closing.lines}/>
            <p className="kn-ps-note">{copy.closing.note}</p>
            <div className="kn-ps-actions">
              <Link href={copy.closing.cta.href} className="kn-ps-cta">{copy.closing.cta.label}<ArrowUpRight size={20} aria-hidden="true"/></Link>
              <button type="button" className="kn-ps-start" onClick={onStart}>{copy.closing.start}</button>
            </div>
          </section>
        </div>
        <nav className="kn-ps-controls" aria-label="플레이어 이야기 이동">
          <button type="button" className="kn-ps-skip" onClick={onStart}>진단 바로 시작</button>
          <button type="button" onClick={()=>step(-1)} aria-disabled={key===0} aria-label="이전 장면"><ChevronLeft size={20} aria-hidden="true"/></button>
          <button type="button" onClick={()=>step(1)} aria-disabled={key===LAST_KEY} aria-label="다음 장면"><ChevronRight size={20} aria-hidden="true"/></button>
        </nav>
      </div>
    </section>
  </main>;
}
