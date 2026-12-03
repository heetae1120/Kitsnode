"use client";
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {ArrowUpRight} from 'lucide-react';
import {technology} from '@/data/agency-content';
import {visuals} from './home-visuals';

/**
 * Data and technology. On wide screens the three capabilities scroll past on the left
 * while one pinned panel on the right shows the illustration of whichever is in the
 * middle of the screen. On phones each capability carries its own illustration.
 */
export function HomeTechnology(){
  const list=useRef<HTMLOListElement>(null);
  const [current,setCurrent]=useState(0);

  useEffect(()=>{
    const items=[...(list.current?.querySelectorAll<HTMLElement>('.kn-tech-item')??[])];
    if(!items.length)return;
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting)setCurrent(items.indexOf(entry.target as HTMLElement));
    },{rootMargin:'-48% 0px -48% 0px'});
    items.forEach(item=>observer.observe(item));
    return ()=>observer.disconnect();
  },[]);

  return <section className="kn-tech" id="technology" data-tone="light" aria-labelledby="kn-tech-title">
    <div className="kn-wrap">
      <header className="kn-tech-head">
        <h2 id="kn-tech-title" className="kn-display">{technology.title.map(line=><span className="kn-mask" key={line} data-reveal="mask"><span>{line}</span></span>)}</h2>
        <div className="kn-tech-lede">
          <p data-reveal="">{technology.lede.map(line=><span key={line}>{line}</span>)}</p>
          <p data-reveal="">{technology.detail.map(line=><span key={line}>{line}</span>)}</p>
        </div>
      </header>
      <div className="kn-tech-body">
        <ol className="kn-tech-list" ref={list}>
          {technology.items.map((item,index)=>{
            const Visual=visuals[item.id];
            return <li key={item.id} className="kn-tech-item" data-active={current===index} aria-labelledby={'kn-tech-'+item.id}>
              <span className="kn-tech-index" aria-hidden="true">{item.index}</span>
              <p className="kn-tech-name" lang="en">{item.name}</p>
              <h3 id={'kn-tech-'+item.id}>{item.title}</h3>
              <ul className="kn-tech-points">{item.points.map(point=><li key={point}>{point}</li>)}</ul>
              <p className="kn-tech-note">{item.note}</p>
              <Link className="kn-link" href={item.link.href}>{item.link.label}<ArrowUpRight size={18} aria-hidden="true"/></Link>
              <div className="kn-tech-inline"><Visual/></div>
            </li>;
          })}
        </ol>
        <div className="kn-tech-stage" aria-hidden="true">
          <div className="kn-tech-panel">
            <div className="kn-tech-panel-head"><span>{technology.items[current].index}</span><span lang="en">{technology.items[current].name}</span></div>
            {technology.items.map((item,index)=>{
              const Visual=visuals[item.id];
              return <div key={item.id} className="kn-tech-frame" data-active={current===index}>{current===index&&<Visual/>}</div>;
            })}
          </div>
        </div>
      </div>
    </div>
    <div className="kn-tech-close">
      <div className="kn-wrap">
        <p className="kn-close-line">{technology.close.lines.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</p>
        <p className="kn-close-question">{technology.close.question.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</p>
      </div>
    </div>
  </section>;
}
