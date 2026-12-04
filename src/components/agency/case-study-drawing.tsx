/**
 * The case-study product sheet: the brand's power bank and wireless charger, drawn from
 * their real exteriors as an industrial-design study on a dark stone plinth.
 *
 * - Power bank: a compact rounded slab (about 0.69 : 1), a parting line a fifth of the way
 *   down, a display window at the upper left; shown in front and side elevation.
 * - Wireless charger: a cone with a light cap over its upper third, a dark body, and an
 *   orange charging disc on its front-left at the height of the cap line.
 *
 * Proportions follow the product photographs; there are no dimensions, specifications,
 * display digits or logos. Construction and elevation lines are thin and ivory; one
 * orange orbit with four nodes ties the products together and to the growth line above.
 *
 * Every line has pathLength 1 so CSS can draw it in. (No non-scaling strokes: Chrome does
 * not keep pathLength exact on them.) Groups carry data-step, which the section's
 * stylesheet uses to order the drawing: construction, outlines, products, orbit, nodes.
 */
// The cone's outline: top 76 wide at y 262, base 250 wide on the plinth, softened corners.
const CONE='M722 262 L798 262 L880 546 Q884 560 868 560 L652 560 Q636 560 640 546 Z';

export function CaseStudyDrawing({withRender}:{withRender:boolean}){
  return <svg className="kn-cs-drawing" viewBox="0 0 1000 720" focusable="false" aria-hidden="true" data-render={withRender?'':undefined}>
    <defs>
      <linearGradient id="kn-cs-ivory" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f1ece2"/><stop offset=".55" stopColor="#dfd8ca"/><stop offset="1" stopColor="#bdb4a5"/>
      </linearGradient>
      <linearGradient id="kn-cs-cap" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#e4e0d6"/><stop offset=".6" stopColor="#d3cfc5"/><stop offset="1" stopColor="#a9a59c"/>
      </linearGradient>
      <linearGradient id="kn-cs-body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#6a6970"/><stop offset=".45" stopColor="#5a5960"/><stop offset="1" stopColor="#38373d"/>
      </linearGradient>
      <linearGradient id="kn-cs-disc" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f0c184"/><stop offset="1" stopColor="#d99a52"/>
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
      <clipPath id="kn-cs-cone"><path d={CONE}/></clipPath>
      <filter id="kn-cs-grain" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/>
        <feColorMatrix in="n" values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 .22 0"/>
        <feComposite in2="SourceGraphic" operator="in"/>
        <feBlend in="SourceGraphic" mode="overlay"/>
      </filter>
      <filter id="kn-cs-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
    </defs>

    {/* Warm light from behind the products, and the plinth they rest on. */}
    <ellipse className="kn-cs-warm" cx="560" cy="380" rx="430" ry="300" fill="url(#kn-cs-glow)"/>
    <g className="kn-cs-plinth" data-step="plinth">
      <path d="M150 560 L860 560 L940 612 L70 612 Z" fill="url(#kn-cs-stone-top)" filter="url(#kn-cs-grain)"/>
      <path d="M70 612 L940 612 L940 690 L70 690 Z" fill="url(#kn-cs-stone-front)" filter="url(#kn-cs-grain)"/>
      <path className="kn-cs-edge" d="M70 612 L940 612" pathLength={1}/>
    </g>

    {/* Construction: centre lines, baselines and radius circles, without dimensions. */}
    <g className="kn-cs-construct" data-step="construct">
      <path d="M431 120 V600" className="kn-cs-center" pathLength={1}/>
      <path d="M760 170 V600" className="kn-cs-center" pathLength={1}/>
      <path d="M40 560 H960" pathLength={1}/>
      <path d="M120 180 H600" pathLength={1}/>
      <path d="M600 262 H960" pathLength={1}/>
      <path d="M120 256 H300" pathLength={1}/>
      <circle cx="344" cy="224" r="44" pathLength={1}/>
      <circle cx="698" cy="360" r="78" pathLength={1}/>
      <path d="M698 270 V450 M608 360 H788" pathLength={1}/>
      <path d="M640 546 L590 380 M880 546 L930 380" pathLength={1}/>
    </g>

    {/* Side elevation of the power bank: its depth, the parting line and the port. */}
    <g className="kn-cs-outline" data-step="outline">
      <rect x="176" y="180" width="92" height="380" rx="32" pathLength={1}/>
      <path d="M180 256 H264" className="kn-cs-hidden" pathLength={1}/>
      <rect x="207" y="532" width="30" height="10" rx="5" pathLength={1}/>
      <path d="M162 180 H152 M162 560 H152 M157 180 V560" className="kn-cs-guide" pathLength={1}/>
    </g>

    {/* Front elevation of the power bank: matte ivory, parting line, display window. */}
    <g className="kn-cs-product" data-step="product">
      <ellipse cx="431" cy="566" rx="160" ry="13" fill="#000" opacity=".55" filter="url(#kn-cs-soft)"/>
      <rect x="300" y="180" width="262" height="380" rx="46" fill="url(#kn-cs-ivory)"/>
      <rect x="300" y="180" width="262" height="380" rx="46" fill="none" filter="url(#kn-cs-grain)" opacity=".5"/>
      <rect x="556" y="210" width="6" height="320" rx="3" fill="url(#kn-cs-rim)"/>
      <path d="M306 256 H556" stroke="#a69d8e" strokeWidth="1.4"/>
      <path d="M306 258 H556" stroke="#fff" strokeOpacity=".45" strokeWidth="1"/>
      <rect x="326" y="200" width="86" height="40" rx="12" fill="#232120"/>
      <circle cx="402" cy="210" r="3" fill="#ec7a32"/>
      <rect x="312" y="192" width="238" height="356" rx="36" fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="1"/>
    </g>
    <g className="kn-cs-outline" data-step="outline">
      <rect x="300" y="180" width="262" height="380" rx="46" pathLength={1}/>
    </g>

    {/* The wireless charger: a cone with a light cap, a dark body and an orange disc. */}
    <g className="kn-cs-product" data-step="product">
      <ellipse cx="760" cy="566" rx="140" ry="12" fill="#000" opacity=".6" filter="url(#kn-cs-soft)"/>
      <g clipPath="url(#kn-cs-cone)">
        <rect x="620" y="250" width="280" height="320" fill="url(#kn-cs-body)"/>
        <path d="M620 250 H900 V352 L620 374 Z" fill="url(#kn-cs-cap)"/>
        <path d="M620 374 L900 352" stroke="#2c2b30" strokeOpacity=".5" strokeWidth="1.2"/>
      </g>
      <ellipse cx="760" cy="262" rx="38" ry="7" fill="#e9e6de"/>
      <ellipse cx="760" cy="262" rx="15" ry="3.6" fill="#8d8a83"/>
      <path d="M876 520 Q880 546 868 556" stroke="#ec7a32" strokeOpacity=".7" strokeWidth="3" fill="none"/>
      {/* The disc: its edge first, then its face, turned a little towards the left. */}
      <ellipse cx="710" cy="362" rx="54" ry="62" fill="#c48a49"/>
      <ellipse cx="698" cy="360" rx="54" ry="62" fill="url(#kn-cs-disc)"/>
      <ellipse cx="698" cy="360" rx="46" ry="54" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="1"/>
    </g>
    <g className="kn-cs-outline" data-step="outline">
      <path d={CONE} pathLength={1}/>
      <ellipse cx="698" cy="360" rx="54" ry="62" pathLength={1}/>
    </g>

    {/* One orange orbit through both products and up towards the growth line. */}
    <g className="kn-cs-orbit" data-step="orbit">
      <path d="M120 470 C 220 250, 520 150, 760 210 S 990 120, 1000 40" pathLength={1}/>
      <path d="M431 470 C 520 530, 640 470, 698 360" className="kn-cs-orbit-2" pathLength={1}/>
    </g>
    <g className="kn-cs-nodes" data-step="nodes">
      <circle cx="319" cy="266" r="6"/><circle cx="760" cy="210" r="6"/><circle cx="698" cy="360" r="5"/><circle cx="431" cy="470" r="5"/>
      <circle cx="760" cy="210" r="14" className="kn-cs-ring"/>
    </g>
  </svg>;
}
