import type { CSSProperties } from 'react';
import './signal-wave-background.css';

// Two fans share a shallow trough, then open at different heights along the right edge.
function upperStrand(t: number) {
  return `M -40 ${630 + 35*t}
    C 110 645, ${155 + 30*t} ${460 + 26*t}, 322 ${498 + 16*t}
    S 557 ${609 - 28*t}, 674 ${521 - 48*t}
    C 800 ${437 - 34*t}, ${818 + 42*t} ${209 + 8*t}, 1020 ${174 + 124*t}`;
}
function lowerStrand(t: number) {
  return `M ${70 + 110*t} 648 C 274 ${604 - 34*t}, 347 ${653 - 22*t}, 506 ${599 - 21*t}
    S 683 ${543 + 12*t}, 767 ${483 - 19*t}
    S 932 ${349 + 89*t}, 1020 ${352 + 112*t}`;
}
const spine = upperStrand(0).replace(/\s+/g, ' ');
const upperFan = Array.from({length: 7}, (_, i) => upperStrand((i + 1) / 7));
const lowerFan = Array.from({length: 5}, (_, i) => lowerStrand(i / 4));
const signals = [
  [408,531], [487,504], [569,471], [653,443], [750,341],
  [775,293], [805,250], [854,184], [913,98], [970,30],
];

/** One decorative drawing shared by both flows. Its only input is the visible diagnosis state. */
export function SignalWaveBackground({step, steps, fraction, quiet = false}: {
  step: number; steps: number; fraction: number; quiet?: boolean;
}) {
  const progress = Math.min(1, Math.max(0, (step - 1 + fraction) / steps));
  // Keep the node inside the visible part of the path, away from the faded ends.
  const distance = .43 + .49 * progress;
  return <div className="kn-signal" aria-hidden="true" data-progress={progress} data-quiet={quiet || undefined}>
    <svg viewBox="0 0 1000 620" preserveAspectRatio="none" focusable="false" style={{
      '--signal-path': `path("${spine}")`, '--node-distance': `${distance * 100}%`,
    } as CSSProperties}>
      <g className="kn-signal-fan">{upperFan.map((d, i) => <path key={d} d={d} data-pending={i % 2 === 1 && i / upperFan.length > progress || undefined}/>)}</g>
      <g className="kn-signal-fan kn-signal-lower">{lowerFan.map((d, i) => <path key={d} d={d} data-pending={i % 2 === 1 && i / lowerFan.length > progress || undefined}/>)}</g>
      <path d={spine} className="kn-signal-guide"/>
      <path d={spine} className="kn-signal-active" pathLength="1" strokeDasharray="1 1" strokeDashoffset={1 - distance}/>
      {signals.map(([x, y], index) => <g className="kn-signal-stem" key={x}
        data-connected={index < progress * signals.length || undefined}>
        <line x1={x} x2={x} y1={y} y2="620"/>
        <circle cx={x} cy={y} r="1.65"/>
      </g>)}
      <circle className="kn-signal-node" r="2.8"/>
    </svg>
  </div>;
}
