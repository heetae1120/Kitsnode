import {technology} from '@/data/agency-content';
import {serviceImages} from './tech-card-images';

/**
 * The advertising and analysis services as four still cards, one row on wide screens.
 * The cards are not links or buttons: hovering one only enlarges its image, inside the
 * image frame. The services themselves are reached from the header and the diagnosis link.
 */
export function HomeTechnology(){
  return <section className="kn-tech" id="technology" data-tone="light" aria-labelledby="kn-tech-title">
    <div className="kn-wrap kn-tech-wrap">
      <header className="kn-tech-head">
        <h2 id="kn-tech-title" className="kn-tech-title">{technology.title.map((line,n)=><span className="kn-mask" key={line} data-reveal="mask"><span style={{'--line':n} as React.CSSProperties}>{line}</span></span>)}</h2>
        <p className="kn-tech-lede" data-reveal="">{technology.lede.map(line=><span key={line}>{line}</span>)}</p>
      </header>
      <ul className="kn-svc-grid">
        {technology.cards.map(item=>{
          const Picture=serviceImages[item.id];
          return <li key={item.id} className="kn-svc-card kn-glass">
            <span className="kn-svc-image"><span className="kn-svc-zoom"><Picture/></span></span>
            <span className="kn-svc-meta"><span className="kn-svc-index">{item.index}</span><span className="kn-svc-name" lang="en">{item.name}</span></span>
            <h3 className="kn-svc-title">{item.title.map(line=><span key={line}>{line}</span>)}</h3>
          </li>;
        })}
      </ul>
      <p className="kn-tech-example">{technology.example}</p>
    </div>
  </section>;
}
