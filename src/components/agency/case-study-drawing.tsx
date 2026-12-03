/**
 * The case-study product sheet: a power bank and a USB-C wall charger drawn as an
 * industrial-design study on a dark stone plinth. Construction and elevation lines are
 * thin and ivory; the two products are matte ivory planes; one orange orbit with three
 * nodes ties them together and to the growth line above. No dimensions, no specifications,
 * no logos: it stands for the brand's category, not for a specific model.
 *
 * Every line has pathLength 1 so CSS can draw it in. (No non-scaling strokes: Chrome does
 * not keep pathLength exact on them.) Groups carry data-step, which the
 * section's stylesheet uses to order the drawing: construction, outlines, products,
 * orbit, nodes.
 */

export function CaseStudyDrawing({withRender}:{withRender:boolean}){
  return <svg className="kn-cs-drawing" viewBox="0 0 1000 720" focusable="false" aria-hidden="true" data-render={withRender?'':undefined}>
    <defs>
      <linearGradient id="kn-cs-ivory" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#efe9dd"/><stop offset=".55" stopColor="#ddd5c6"/><stop offset="1" stopColor="#b9b0a0"/>
      </linearGradient>
      <linearGradient id="kn-cs-ivory-side" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#c9c0b0"/><stop offset="1" stopColor="#a89f90"/>
      </linearGradient>
      <linearGradient id="kn-cs-rim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ec7a32" stopOpacity="0"/><stop offset=".5" stopColor="#ec7a32" stopOpacity=".9"/><stop offset="1" stopColor="#ec7a32" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id="kn-cs-stone-top" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2a2a2e"/><stop offset="1" stopColor="#1c1c20"/>
      </linearGradient>
      <linearGradient id="kn-cs-stone-front" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#18181b"/><stop offset="1" stopColor="#0e0e10"/>
      </linearGradient>
      <radialGradient id="kn-cs-glow" cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#ec7a32" stopOpacity=".22"/><stop offset="1" stopColor="#ec7a32" stopOpacity="0"/>
      </radialGradient>
      <filter id="kn-cs-grain" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/>
        <feColorMatrix in="n" values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .22 0"/>
        <feComposite in2="SourceGraphic" operator="in"/>
        <feBlend in="SourceGraphic" mode="overlay"/>
      </filter>
      <filter id="kn-cs-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
    </defs>

    {/* Warm light from behind the products, and the plinth they rest on. */}
    <ellipse className="kn-cs-warm" cx="540" cy="360" rx="420" ry="300" fill="url(#kn-cs-glow)"/>
    <g className="kn-cs-plinth" data-step="plinth">
      <path d="M150 560 L860 560 L940 612 L70 612 Z" fill="url(#kn-cs-stone-top)" filter="url(#kn-cs-grain)"/>
      <path d="M70 612 L940 612 L940 690 L70 690 Z" fill="url(#kn-cs-stone-front)" filter="url(#kn-cs-grain)"/>
      <path className="kn-cs-edge" d="M70 612 L940 612" pathLength={1}/>
    </g>

    {/* Construction: centre lines, baselines and radius circles, without dimensions. */}
    <g className="kn-cs-construct" data-step="construct">
      <path d="M460 40 V600" className="kn-cs-center" pathLength={1}/>
      <path d="M735 230 V600" className="kn-cs-center" pathLength={1}/>
      <path d="M40 560 H960" pathLength={1}/>
      <path d="M40 120 H600" pathLength={1}/>
      <path d="M600 300 H960" pathLength={1}/>
      <circle cx="372" cy="156" r="36" pathLength={1}/>
      <circle cx="680" cy="330" r="28" pathLength={1}/>
      <path d="M372 112 V200 M328 156 H416" pathLength={1}/>
      <path d="M600 120 L620 100 M600 300 L620 280" pathLength={1}/>
    </g>

    {/* Side elevation of the power bank, with the USB-C port and the parting line. */}
    <g className="kn-cs-outline" data-step="outline">
      <rect x="214" y="120" width="62" height="440" rx="22" pathLength={1}/>
      <path d="M245 124 V556" className="kn-cs-hidden" pathLength={1}/>
      <rect x="230" y="530" width="30" height="10" rx="5" pathLength={1}/>
      <path d="M200 120 H190 M200 560 H190 M195 120 V560" className="kn-cs-guide" pathLength={1}/>
    </g>

    {/* Front elevation of the power bank: the product, matte ivory, standing on the plinth. */}
    <g className="kn-cs-product" data-step="product">
      <ellipse cx="460" cy="566" rx="170" ry="14" fill="#000" opacity=".55" filter="url(#kn-cs-soft)"/>
      <rect x="336" y="120" width="248" height="440" rx="40" fill="url(#kn-cs-ivory)"/>
      <rect x="336" y="120" width="248" height="440" rx="40" fill="none" filter="url(#kn-cs-grain)" opacity=".5"/>
      <rect x="578" y="150" width="6" height="380" rx="3" fill="url(#kn-cs-rim)"/>
      <rect x="348" y="132" width="224" height="416" rx="31" fill="none" stroke="#fff" strokeOpacity=".35" strokeWidth="1"/>
      {[0,1,2,3].map(i=><circle key={i} cx={433+i*18} cy="506" r="3.2" fill={i<3?'#ec7a32':'#9b9384'} opacity={i<3?.9:.7}/>)}
      <rect x="440" y="530" width="40" height="11" rx="5.5" fill="#2a2724"/>
    </g>
    <g className="kn-cs-outline" data-step="outline">
      <rect x="336" y="120" width="248" height="440" rx="40" pathLength={1}/>
    </g>

    {/* The wall charger: front with its USB-C port, side with the plug pins. */}
    <g className="kn-cs-product" data-step="product">
      <ellipse cx="735" cy="566" rx="110" ry="10" fill="#000" opacity=".55" filter="url(#kn-cs-soft)"/>
      <rect x="650" y="300" width="170" height="260" rx="30" fill="url(#kn-cs-ivory)"/>
      <rect x="650" y="300" width="170" height="260" rx="30" fill="none" filter="url(#kn-cs-grain)" opacity=".5"/>
      <rect x="814" y="330" width="6" height="200" rx="3" fill="url(#kn-cs-rim)"/>
      <rect x="715" y="476" width="40" height="11" rx="5.5" fill="#2a2724"/>
      <path d="M672 300 h126" stroke="#fff" strokeOpacity=".4"/>
    </g>
    <g className="kn-cs-outline" data-step="outline">
      <rect x="650" y="300" width="170" height="260" rx="30" pathLength={1}/>
      <rect x="866" y="330" width="58" height="200" rx="18" pathLength={1}/>
      <path d="M924 395 H960 M924 465 H960" className="kn-cs-pin" pathLength={1}/>
      <rect x="924" y="388" width="36" height="14" rx="3" pathLength={1}/>
      <rect x="924" y="458" width="36" height="14" rx="3" pathLength={1}/>
      <path d="M836 430 H856" className="kn-cs-guide" pathLength={1}/>
    </g>

    {/* One orange orbit through both products and up towards the growth line. */}
    <g className="kn-cs-orbit" data-step="orbit">
      <path d="M120 470 C 220 250, 520 150, 760 210 S 990 120, 1000 40" pathLength={1}/>
      <path d="M460 470 C 560 520, 700 520, 735 430" className="kn-cs-orbit-2" pathLength={1}/>
    </g>
    <g className="kn-cs-nodes" data-step="nodes">
      <circle cx="319" cy="266" r="6"/><circle cx="760" cy="210" r="6"/><circle cx="735" cy="430" r="5"/><circle cx="460" cy="470" r="5"/>
      <circle cx="760" cy="210" r="14" className="kn-cs-ring"/>
    </g>
  </svg>;
}
