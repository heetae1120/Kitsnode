"use client";
import {useRef} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {ArrowUpRight} from 'lucide-react';
import {diagnosis} from '@/data/agency-content';

/**
 * The close of the home page: the question, one line of context and one way forward. The
 * Starter / Player choice itself stays on /tools/, where the link leads. On a plain click
 * the page settles out briefly before the choice page opens; modified clicks (new tab,
 * new window) and reduced motion go straight through.
 */
export function HomeDiagnosis(){
  const router=useRouter();
  const root=useRef<HTMLElement>(null);
  function leave(event:React.MouseEvent<HTMLAnchorElement>){
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    event.preventDefault();
    root.current?.closest<HTMLElement>('.kn-home')?.setAttribute('data-leaving','');
    window.setTimeout(()=>router.push(diagnosis.cta.href),240);
  }
  return <section className="kn-diagnosis" id="diagnosis" ref={root} data-tone="light" aria-labelledby="kn-diagnosis-title">
    <div className="kn-wrap kn-diagnosis-inner">
      <h2 id="kn-diagnosis-title" className="kn-diagnosis-title">{diagnosis.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
      <div className="kn-diagnosis-foot" data-reveal="">
        <p>{diagnosis.lede.map(line=><span key={line}>{line}</span>)}</p>
        <Link href={diagnosis.cta.href} className="kn-diagnosis-cta" onClick={leave}>
          <span>{diagnosis.cta.label}</span><span className="kn-diagnosis-arrow" aria-hidden="true"><ArrowUpRight size={26}/></span>
        </Link>
      </div>
    </div>
  </section>;
}
