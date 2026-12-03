"use client";
import Link from 'next/link';
import {ArrowUpRight} from 'lucide-react';
import {diagnosis} from '@/data/agency-content';

const base=process.env.NEXT_PUBLIC_BASE_PATH||'';

/**
 * The /tools/ choice between Starter and Player, brought onto the home page. Each half is
 * one link into the same diagnosis the choice page opens: /tools/starter/ starts the
 * starter flow directly and /tools/player/ the player flow. Hovering or focusing a half
 * widens it. Phones stack the two halves.
 */
export function HomeDiagnosis(){
  return <section className="kn-diagnosis" id="diagnosis" data-tone="light" aria-labelledby="kn-diagnosis-title">
    <header className="kn-wrap kn-diagnosis-head">
      <h2 id="kn-diagnosis-title" className="kn-display">{diagnosis.title.map(line=><span className="kn-mask" key={line} data-reveal="mask"><span>{line}</span></span>)}</h2>
      <p data-reveal="">{diagnosis.lede.map(line=><span key={line}>{line}</span>)}</p>
    </header>
    <div className="kn-choice">
      {diagnosis.options.map(option=><Link key={option.id} href={option.href} className="kn-choice-half" data-mode={option.id} aria-labelledby={`kn-choice-${option.id}-title kn-choice-${option.id}-cta`}>
        <span className="kn-choice-art" aria-hidden="true"><img src={base+option.image} alt="" loading="lazy" decoding="async"/></span>
        <span className="kn-choice-copy">
          <span className="kn-choice-name" lang="en">{option.name}<small>{option.label}</small></span>
          <span className="kn-choice-title" id={`kn-choice-${option.id}-title`}>{option.title}</span>
          <span className="kn-choice-text">{option.description}</span>
          <span className="kn-choice-cta" id={`kn-choice-${option.id}-cta`}>{option.cta}<ArrowUpRight size={22} aria-hidden="true"/></span>
        </span>
      </Link>)}
    </div>
    <nav className="kn-wrap kn-diagnosis-more" aria-label="다른 진단과 상담">
      {diagnosis.more.map(item=><Link key={item.href} href={item.href} className="kn-link">{item.label}<ArrowUpRight size={18} aria-hidden="true"/></Link>)}
    </nav>
  </section>;
}
