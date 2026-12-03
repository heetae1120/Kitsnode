"use client";
import {useEffect,useId,useRef,useState} from 'react';

/**
 * The four technology card graphics, in the drawing language of the product sheet: thin
 * ivory construction lines, orange data, small nodes. Every value is a fixed example and
 * each graphic says so. A graphic runs only while its card is on screen; with reduced
 * motion it shows its last frame.
 */
function useLoop(duration:number){
  const root=useRef<SVGSVGElement>(null);
  const [t,setT]=useState(1);
  useEffect(()=>{
    const el=root.current;
    if(!el)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){setT(1);return;}
    let frame=0,start=0,visible=false;
    const tick=(now:number)=>{
      if(!start)start=now;
      setT(((now-start)%duration)/duration);
      if(visible)frame=requestAnimationFrame(tick);
    };
    const observer=new IntersectionObserver(([entry])=>{
      const next=entry.isIntersecting&&entry.intersectionRatio>.5;
      if(next&&!visible){visible=true;start=0;frame=requestAnimationFrame(tick);}
      if(!next&&visible){visible=false;cancelAnimationFrame(frame);}
    },{threshold:[0,.5,1]});
    observer.observe(el);
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[duration]);
  return [root,t] as const;
}
const clamp01=(x:number)=>Math.min(1,Math.max(0,x));
const ease=(x:number)=>{x=clamp01(x);return x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2;};
const won=(n:number)=>Math.round(n).toLocaleString('ko-KR');
const W=400,H=240;

function Frame({children,label,svg}:{children:React.ReactNode;label:string;svg:React.RefObject<SVGSVGElement|null>}){
  return <svg ref={svg} className="kn-tc-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
    <text className="kn-tc-example" x={W-12} y={18}>예시 데이터</text>
    {children}
  </svg>;
}

/* 01 — ROAS against the margin left after ad spend, over one example day. */
const MARGIN=.34;
const roas=[520,560,610,590,540,470,380,330,300,290,310,360,420,450,430,390,340,300,260,240,250,300,380,460,520];
const profit=(r:number)=>(MARGIN-100/r)*100;
export function RoasCard(){
  const [svg,t]=useLoop(9000);
  // One clip per card: the carousel repeats its cards, so ids must not collide.
  const clip='kn-tc-roas-'+useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const L=28,R=W-16,T=58,B=H-34;
  const x=(h:number)=>L+(R-L)*h/24;
  const yR=(v:number)=>T+(B-T)*(1-(v-200)/450);
  const yP=(v:number)=>T+(B-T)*(1-(v+16)/44);
  const path=(f:(v:number)=>number,vals:number[])=>vals.map((v,h)=>`${h?'L':'M'}${x(h).toFixed(1)} ${f(v).toFixed(1)}`).join('');
  const sweep=t>=1?24:ease(t/.85)*24,hour=Math.min(24,Math.floor(sweep));
  const r=roas[hour],p=profit(r);
  return <Frame svg={svg} label={`예시: 하루 동안의 ROAS와 광고비를 뺀 이익률. 손익분기 ROAS ${Math.round(100/MARGIN)}% 아래에서는 이익이 손실로 바뀝니다.`}>
    <text className="kn-tc-read" x="12" y="24">{String(hour).padStart(2,'0')}:00</text>
    <text className="kn-tc-big" x="12" y="48">ROAS {r}%</text>
    <text className="kn-tc-big is-orange" x="150" y="48" data-loss={p<0?'':undefined}>이익 {p>0?'+':''}{p.toFixed(1)}%</text>
    {[0,6,12,18,24].map(h=><g key={h}><line className="kn-tc-rule" x1={x(h)} x2={x(h)} y1={T} y2={B}/><text className="kn-tc-tick" x={x(h)} y={H-14}>{String(h).padStart(2,'0')}</text></g>)}
    <line className="kn-tc-dash" x1={L} x2={R} y1={yP(0)} y2={yP(0)}/>
    <clipPath id={clip}><rect x="0" y="0" width={x(sweep)} height={H}/></clipPath>
    <g clipPath={`url(#${clip})`}>
      <path className="kn-tc-line" d={path(yR,roas)}/>
      <path className="kn-tc-data" d={path(yP,roas.map(profit))}/>
    </g>
    <line className="kn-tc-cursor" x1={x(sweep)} x2={x(sweep)} y1={T-4} y2={B}/>
    <circle className="kn-tc-node" cx={x(sweep)} cy={yP(profit(roas[Math.min(24,Math.round(sweep))]))} r="4" data-loss={p<0?'':undefined}/>
  </Frame>;
}

/* 02 — bids settling against a cost-per-order goal. */
const bids=[
  {name:'무선 가습기',from:.78,to:.62,bid:[820,690]},
  {name:'가습기 추천',from:.42,to:.54,bid:[540,610]},
  {name:'초음파 가습기',from:.7,to:.5,bid:[710,560]},
  {name:'대용량 가습기',from:.9,to:0,bid:[960,0]},
];
export function BiddingCard(){
  const [svg,t]=useLoop(7000);
  const k=t>=1?1:ease((t-.15)/.5);
  const L=112,R=W-70,top=62,gap=40;
  return <Frame svg={svg} label="예시: 목표 효율에 맞춰 키워드별 입찰가가 조정되는 과정. 효율이 낮은 키워드는 집행을 멈춥니다.">
    <text className="kn-tc-read" x="12" y="24">목표 주문당 광고비</text>
    <text className="kn-tc-big" x="12" y="48">9,000원</text>
    {bids.map((b,i)=>{
      const y=top+i*gap+14;
      const stopped=b.to===0&&k>.96;
      const pos=stopped?b.from:b.from+(b.to-b.from)*k;
      const value=stopped?'중지':won(b.bid[0]+(b.bid[1]-b.bid[0])*k)+'원';
      return <g key={b.name} data-stopped={stopped?'':undefined}>
        <text className="kn-tc-label" x="12" y={y+4}>{b.name}</text>
        <line className="kn-tc-rule" x1={L} x2={R} y1={y} y2={y}/>
        <line className="kn-tc-trail" x1={L+(R-L)*b.from} x2={L+(R-L)*pos} y1={y} y2={y}/>
        <circle className="kn-tc-ghost" cx={L+(R-L)*b.from} cy={y} r="3"/>
        <circle className="kn-tc-node" cx={L+(R-L)*pos} cy={y} r="4.5"/>
        <text className="kn-tc-value" x={W-12} y={y+4}>{value}</text>
      </g>;
    })}
    <line className="kn-tc-dash is-orange" x1={L+(R-L)*.58} x2={L+(R-L)*.58} y1={top} y2={top+gap*4-6}/>
  </Frame>;
}

/* 03 — a search term branching into related keywords and their click costs. */
const query='무선 가습기';
const related=[{name:'가습기 추천',cpc:540,level:.55},{name:'초음파 가습기',cpc:710,level:.8},{name:'사무실 미니 가습기',cpc:410,level:.35}];
export function CpcCard(){
  const [svg,t]=useLoop(8000);
  const typed=t>=1?query.length:Math.round(clamp01(t/.22)*query.length);
  const branch=(i:number)=>t>=1?1:ease((t-.26-i*.1)/.22);
  return <Frame svg={svg} label={`예시: "${query}" 검색어에서 연관 키워드와 클릭당 광고비를 찾는 과정.`}>
    <circle className="kn-tc-lens" cx="22" cy="40" r="7"/><line className="kn-tc-lens" x1="27" y1="45" x2="32" y2="50"/>
    <text className="kn-tc-query" x="42" y="47">{query.slice(0,typed)}</text>
    <line className="kn-tc-line" x1="12" x2={W-12} y1="62" y2="62"/>
    <text className="kn-tc-read is-right" x={W-12} y="47">{t>=.24||t>=1?'월 18,400회':''}</text>
    {related.map((r,i)=>{
      const y=104+i*44,b=branch(i);
      return <g key={r.name} style={{opacity:b>0?1:0}}>
        <path className="kn-tc-data" d={`M40 62 C 40 ${y}, 60 ${y}, 84 ${y}`} pathLength={1} style={{strokeDasharray:1,strokeDashoffset:1-b}}/>
        <circle className="kn-tc-node" cx="84" cy={y} r="4"/>
        <text className="kn-tc-label" x="98" y={y+4}>{r.name}</text>
        <line className="kn-tc-rule" x1="250" x2="320" y1={y} y2={y}/>
        <line className="kn-tc-bar" x1="250" x2={250+70*r.level*b} y1={y} y2={y}/>
        <text className="kn-tc-value" x={W-12} y={y+4}>{won(r.cpc)}원</text>
      </g>;
    })}
    <text className="kn-tc-tick is-left" x="250" y={H-14}>경쟁도</text>
    <text className="kn-tc-tick is-right" x={W-12} y={H-14}>클릭당 광고비</text>
  </Frame>;
}

/* 04 — from sales to what is left: cost, platform fee and ad spend come off in turn. */
const steps=[{label:'매출',value:100,kind:'total'},{label:'원가',value:-38,kind:'cost'},{label:'수수료',value:-11,kind:'cost'},{label:'광고비',value:-27,kind:'cost'},{label:'이익',value:24,kind:'result'}] as const;
export function ProfitCard(){
  const [svg,t]=useLoop(8000);
  const T=84,B=H-38,L=24,R=W-16,slot=(R-L)/steps.length,bw=slot*.46;
  const y=(v:number)=>B-(B-T)*v/100;
  let level=0;
  return <Frame svg={svg} label="예시: 매출 100에서 원가 38, 수수료 11, 광고비 27을 빼면 이익 24가 남습니다.">
    <text className="kn-tc-read" x="12" y="24">매출 100 기준</text>
    <text className="kn-tc-big is-orange" x="12" y="48">남는 이익 24</text>
    <line className="kn-tc-line" x1={L-8} x2={R} y1={B} y2={B}/>
    {steps.map((s,i)=>{
      const k=t>=1?1:ease((t-.08-i*.13)/.16);
      const from=s.kind==='cost'?level:0,to=s.kind==='total'?100:s.kind==='cost'?level+s.value:24;
      const top=Math.max(from,to),bottom=Math.min(from,to);
      const x=L+slot*i+(slot-bw)/2;
      const h=(y(bottom)-y(top))*k;
      const rect=<g key={s.label}>
        {i>0&&<line className="kn-tc-dash" x1={x-(slot-bw)} x2={x} y1={y(level)} y2={y(level)} style={{opacity:k}}/>}
        <rect className={s.kind==='result'?'kn-tc-fill is-orange':s.kind==='cost'?'kn-tc-fill is-cost':'kn-tc-fill'} x={x} width={bw} y={s.kind==='cost'?y(from):y(top)+(y(bottom)-y(top))*(1-k)} height={Math.max(0,h)}/>
        <text className="kn-tc-tick" x={x+bw/2} y={H-18}>{s.label}</text>
        <text className="kn-tc-value is-center" x={x+bw/2} y={y(top)-8} style={{opacity:k}}>{s.value>0?s.value:s.value}</text>
      </g>;
      level=s.kind==='total'?100:s.kind==='cost'?level+s.value:level;
      return rect;
    })}
  </Frame>;
}

export const cardVisuals={roas:RoasCard,bidding:BiddingCard,cpc:CpcCard,profit:ProfitCard} as const;
