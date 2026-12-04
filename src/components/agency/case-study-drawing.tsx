/**
 * The case-study sheet: the brand's power bank and wireless charger as an industrial-design
 * sketch, drawn from the product photographs and nothing else.
 *
 * - Power bank, front and back: a rounded slab about 0.69 : 1 with a corner radius of about
 *   15% of its width. The front has a parting line 18% down and a display window above it
 *   with a small indicator; the back is plain. Its thickness and ports are not shown in the
 *   photographs, so no side view or port is drawn.
 * - Wireless charger, in the photograph's three-quarter view: a cone 1.23 times as tall as
 *   its base is wide, top a third of the base, an opening at the top, a cap line a third of
 *   the way down, a softened base edge, and a round disc on the front left at the cap line.
 *
 * Lines only: nothing is filled. Edges hidden behind the disc are masked away, hidden edges
 * of the cone's base are dashed, and fine hatching marks the charger's dark lower body.
 * There are no dimensions, display digits or logos.
 *
 * Every drawn line has pathLength 1 so the stylesheet can draw it in once, in this order:
 * construction, outlines, details, hatching, notes. Afterwards the sheet stays still.
 */
const BANK={w:220,h:319,r:33,top:151};
const FRONT_X=72,BACK_X=346;
// Charger: cone axis, base and top ellipses.
const C={x:790,baseY:470,baseRx:125,baseRy:24,topY:162,topRx:37.5,topRy:7.5};
const at=(k:number)=>({y:C.topY+(C.baseY-C.topY)*k,rx:C.topRx+(C.baseRx-C.topRx)*k,ry:C.topRy+(C.baseRy-C.topRy)*k});
const cap=at(.32);
const DISC={x:728,y:275,rx:53,ry:60,depth:9};
const arc=(cx:number,cy:number,rx:number,ry:number,front:boolean)=>`M${cx-rx} ${cy} A${rx} ${ry} 0 0 ${front?0:1} ${cx+rx} ${cy}`;

function Bank({x,front}:{x:number;front:boolean}){
  const {w,h,r,top}=BANK,bottom=top+h,part=top+h*.18;
  return <g>
    <g className="kn-sk-outline" data-step="outline">
      <rect x={x} y={top} width={w} height={h} rx={r} pathLength={1}/>
    </g>
    <g className="kn-sk-detail" data-step="detail">
      {/* The fillet's tangent line, just inside the outline. */}
      <rect className="kn-sk-soft" x={x+7} y={top+7} width={w-14} height={h-14} rx={r-6} pathLength={1}/>
      {front&&<>
        <path d={`M${x+5} ${part} H${x+w-5}`} pathLength={1}/>
        <rect x={x+w*.12} y={top+h*.03} width={w*.37} height={h*.12} rx={9} pathLength={1}/>
        <circle cx={x+w*.45} cy={top+h*.06} r={2.6} pathLength={1}/>
      </>}
    </g>
    <g className="kn-sk-hatch" data-step="hatch">
      {Array.from({length:9},(_,i)=><path key={i} d={`M${x+w-4-i*5} ${top+r+10+i*6} V${bottom-r-10-i*4}`}/>)}
    </g>
    <g className="kn-sk-construct" data-step="construct">
      <path d={`M${x+w/2} ${top-26} V${bottom+18}`} className="kn-sk-center" pathLength={1}/>
      <path d={`M${x-14} ${top} H${x+w+14} M${x-14} ${bottom} H${x+w+14}`} pathLength={1}/>
    </g>
  </g>;
}

export function CaseStudyDrawing(){
  const left=C.x-C.baseRx,right=C.x+C.baseRx;
  return <svg className="kn-cs-drawing" viewBox="0 100 1000 450" focusable="false" aria-hidden="true">
    <defs>
      {/* Everything behind the disc is hidden by masking, not by painting over it. */}
      <mask id="kn-sk-behind-disc" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="600">
        <rect width="1000" height="600" fill="#fff"/>
        <ellipse cx={DISC.x+DISC.depth} cy={DISC.y+1} rx={DISC.rx} ry={DISC.ry} fill="#000"/>
        <ellipse cx={DISC.x} cy={DISC.y} rx={DISC.rx} ry={DISC.ry} fill="#000"/>
        <rect x={DISC.x} y={DISC.y-DISC.ry} width={DISC.depth} height={DISC.ry*2} fill="#000"/>
      </mask>
      <clipPath id="kn-sk-body">
        <path d={`M${C.x-cap.rx} ${cap.y+5} L${left} ${C.baseY} A${C.baseRx} ${C.baseRy} 0 0 0 ${right} ${C.baseY} L${C.x+cap.rx} ${cap.y-5} Z`}/>
      </clipPath>
    </defs>

    {/* Ground line and the sheet's construction. */}
    <g className="kn-sk-construct" data-step="construct">
      <path d="M30 470 H970" pathLength={1}/>
      <path d={`M${C.x} ${C.topY-40} V${C.baseY+30}`} className="kn-sk-center" pathLength={1}/>
      <path d={`M${DISC.x-72} ${DISC.y} H${DISC.x+72} M${DISC.x} ${DISC.y-78} V${DISC.y+78}`} className="kn-sk-center" pathLength={1}/>
      <ellipse cx={DISC.x} cy={DISC.y} rx={DISC.rx+16} ry={DISC.ry+16} className="kn-sk-soft" pathLength={1}/>
      <path d={`M${C.x-C.topRx} ${C.topY} L${left-16} ${C.baseY+50} M${C.x+C.topRx} ${C.topY} L${right+16} ${C.baseY+50}`} className="kn-sk-soft" pathLength={1}/>
    </g>

    <Bank x={FRONT_X} front/>
    <Bank x={BACK_X} front={false}/>

    {/* The charger. */}
    <g mask="url(#kn-sk-behind-disc)">
      <g className="kn-sk-outline" data-step="outline">
        <path d={`M${C.x-C.topRx} ${C.topY} L${left+3} ${C.baseY-10} Q${left} ${C.baseY-2} ${left+8} ${C.baseY+4}`} pathLength={1}/>
        <path d={`M${C.x+C.topRx} ${C.topY} L${right-3} ${C.baseY-10} Q${right} ${C.baseY-2} ${right-8} ${C.baseY+4}`} pathLength={1}/>
        <path d={arc(C.x,C.baseY,C.baseRx-6,C.baseRy-2,true)} pathLength={1}/>
        <ellipse cx={C.x} cy={C.topY} rx={C.topRx} ry={C.topRy} pathLength={1}/>
      </g>
      <g className="kn-sk-detail" data-step="detail">
        <path d={arc(C.x,C.baseY,C.baseRx-6,C.baseRy-2,false)} className="kn-sk-hidden" pathLength={1}/>
        <ellipse cx={C.x} cy={C.topY+.5} rx={14} ry={3} pathLength={1}/>
        <path d={arc(C.x,cap.y,cap.rx,cap.ry,true)} transform={`rotate(-5 ${C.x} ${cap.y})`} pathLength={1}/>
        <path d={arc(C.x,C.baseY-12,C.baseRx-8,C.baseRy-3,true)} className="kn-sk-soft" pathLength={1}/>
      </g>
      <g className="kn-sk-hatch" data-step="hatch" clipPath="url(#kn-sk-body)">
        {Array.from({length:30},(_,i)=><path key={i} d={`M${640+i*9} ${C.baseY+30} L${700+i*9} ${cap.y-20}`}/>)}
      </g>
    </g>
    {/* The disc: its face, its rim, and the edge that shows its thickness. */}
    <g className="kn-sk-accent" data-step="outline">
      <ellipse cx={DISC.x} cy={DISC.y} rx={DISC.rx} ry={DISC.ry} pathLength={1}/>
      <path d={`M${DISC.x} ${DISC.y-DISC.ry} L${DISC.x+DISC.depth} ${DISC.y-DISC.ry+1} A${DISC.rx} ${DISC.ry} 0 0 1 ${DISC.x+DISC.depth} ${DISC.y+DISC.ry+1} L${DISC.x} ${DISC.y+DISC.ry}`} pathLength={1}/>
    </g>
    <g className="kn-sk-accent is-soft" data-step="detail">
      <ellipse cx={DISC.x} cy={DISC.y} rx={DISC.rx-8} ry={DISC.ry-9} pathLength={1}/>
    </g>

    {/* Notes, as on a design sheet: names only, no figures. */}
    <g className="kn-sk-notes" data-step="notes">
      <path d={`M${FRONT_X+BANK.w*.31} ${BANK.top+BANK.h*.03} L${FRONT_X+BANK.w*.31} ${BANK.top-30} H${FRONT_X+BANK.w*.31+26}`} className="kn-sk-leader" pathLength={1}/>
      <text x={FRONT_X+BANK.w*.31+32} y={BANK.top-26}>잔량 표시창</text>
      <path d={`M${FRONT_X+5} ${BANK.top+BANK.h*.18} H${FRONT_X-16}`} className="kn-sk-leader" pathLength={1}/>
      <text x={FRONT_X-22} y={BANK.top+BANK.h*.18+4} textAnchor="end">분할선</text>
      <text className="kn-sk-view" x={FRONT_X} y={524}>POWER BANK · FRONT</text>
      <text className="kn-sk-view" x={BACK_X} y={524}>BACK</text>
      <text className="kn-sk-view" x={left} y={524}>WIRELESS CHARGER · 3/4</text>
    </g>
  </svg>;
}
