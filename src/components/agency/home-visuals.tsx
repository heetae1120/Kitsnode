"use client";
import {useEffect,useRef,useState} from 'react';

/**
 * The three illustrations of how we work with data. All of them are drawn in code from
 * fixed example values and labelled as examples: none is connected to an ad account, and
 * none implies a service that bids or monitors on a visitor's behalf.
 */

/** Runs a 0–1 loop while the element is on screen; reduced motion holds the final frame. */
function useLoop(duration:number){
  const root=useRef<HTMLDivElement>(null);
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
      const next=entry.isIntersecting&&el.offsetParent!==null;
      if(next&&!visible){visible=true;start=0;frame=requestAnimationFrame(tick);}
      if(!next&&visible){visible=false;cancelAnimationFrame(frame);}
    },{threshold:.2});
    observer.observe(el);
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[duration]);
  return [root,t] as const;
}

const ease=(x:number)=>x<=0?0:x>=1?1:x<.5?4*x*x*x:1-Math.pow(-2*x+2,3)/2;
const clamp01=(x:number)=>Math.min(1,Math.max(0,x));
const won=(n:number)=>Math.round(n).toLocaleString('ko-KR');

/* 01 — ROAS against what is left after ad spend, over one example day. */
// Contribution before ads as a share of sales; break-even ROAS is 1 / that share.
const MARGIN=.34;
const roasByHour=[520,560,610,590,540,470,380,330,300,290,310,360,420,450,430,390,340,300,260,240,250,300,380,460,520];
const profitShare=(roas:number)=>(MARGIN-100/roas)*100;
const breakEven=Math.round(100/MARGIN);

export function RoasVisual(){
  const [root,t]=useLoop(9000);
  const W=560,H=300,L=44,R=16,T=24,B=40;
  const x=(h:number)=>L+(W-L-R)*h/24;
  const yRoas=(v:number)=>T+(H-T-B)*(1-(v-150)/500);
  const yProfit=(v:number)=>T+(H-T-B)*(1-(v+16)/48);
  const line=(f:(v:number)=>number,values:number[])=>values.map((v,h)=>`${h?'L':'M'}${x(h).toFixed(1)} ${f(v).toFixed(1)}`).join('');
  const sweep=t>=1?24:Math.min(24,ease(clamp01(t/.82))*24);
  const hour=Math.min(24,Math.floor(sweep));
  const roas=roasByHour[hour],profit=profitShare(roas);
  return <div className="kn-viz kn-viz-roas" ref={root}>
    <div className="kn-viz-readout" aria-hidden="true">
      <span><small>{String(hour).padStart(2,'0')}:00 · ROAS</small><b>{roas}%</b></span>
      <span data-state={profit<0?'loss':'gain'}><small>광고비를 뺀 이익</small><b>{profit>0?'+':''}{profit.toFixed(1)}%</b></span>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`예시: 하루 동안 ROAS와 광고비를 뺀 이익률. 손익분기 ROAS ${breakEven}% 아래에서는 ROAS가 높아 보여도 이익이 손실로 바뀝니다.`}>
      <defs><clipPath id="kn-roas-clip"><rect x="0" y="0" height={H} width={x(sweep)}/></clipPath></defs>
      {[0,6,12,18,24].map(h=><g key={h} className="kn-viz-tick"><line x1={x(h)} x2={x(h)} y1={T} y2={H-B}/><text x={x(h)} y={H-14}>{String(h).padStart(2,'0')}</text></g>)}
      <line className="kn-viz-zero" x1={L} x2={W-R} y1={yProfit(0)} y2={yProfit(0)}/>
      <text className="kn-viz-axis-note" x={W-R} y={yProfit(0)-8}>이익 0 · ROAS {breakEven}%</text>
      <g clipPath="url(#kn-roas-clip)">
        <path className="kn-viz-roas-line" d={line(yRoas,roasByHour)}/>
        <path className="kn-viz-profit-line" d={line(yProfit,roasByHour.map(profitShare))}/>
      </g>
      <line className="kn-viz-cursor" x1={x(sweep)} x2={x(sweep)} y1={T-6} y2={H-B}/>
      <circle className="kn-viz-profit-dot" data-state={profit<0?'loss':'gain'} cx={x(sweep)} cy={yProfit(profitShare(roasByHour[Math.min(24,Math.round(sweep))]))} r="5"/>
    </svg>
    <ul className="kn-viz-legend" aria-hidden="true"><li className="is-roas">ROAS</li><li className="is-profit">광고비를 뺀 이익률</li></ul>
    <p className="kn-viz-caption">예시 데이터입니다. 실제 광고 계정과 연결된 화면이 아닙니다.</p>
  </div>;
}

/* 02 — how bids settle against a cost-per-order goal. */
const goal=9000;
// Each keyword: cost per order at the starting bid, the bid, and where it settles.
const keywords=[
  {name:'무선 가습기',from:820,to:690,cpaFrom:11800,cpaTo:8600},
  {name:'가습기 추천',from:540,to:610,cpaFrom:6200,cpaTo:7400},
  {name:'초음파 가습기',from:710,to:560,cpaFrom:13400,cpaTo:8900},
  {name:'미니 가습기',from:380,to:420,cpaFrom:5400,cpaTo:6100},
  {name:'대용량 가습기',from:960,to:0,cpaFrom:21500,cpaTo:0},
];

export function BiddingVisual(){
  const [root,t]=useLoop(8000);
  const k=t>=1?1:ease(clamp01((t-.2)/.5));
  const spendFrom=keywords.reduce((s,w)=>s+w.from,0),spendTo=keywords.reduce((s,w)=>s+w.to,0);
  return <div className="kn-viz kn-viz-bid" ref={root}>
    <div className="kn-viz-readout" aria-hidden="true">
      <span><small>목표 주문당 광고비</small><b>{won(goal)}원</b></span>
      <span><small>클릭당 입찰가 합계</small><b>{won(spendFrom+(spendTo-spendFrom)*k)}원</b></span>
    </div>
    <ol className="kn-bid-rows" aria-label="예시: 목표 주문당 광고비에 맞춰 키워드별 입찰가를 조정한 결과">
      {keywords.map(w=>{
        const bid=w.from+(w.to-w.from)*k,cpa=w.cpaFrom+(w.cpaTo-w.cpaFrom)*k;
        const paused=w.to===0&&k>.98;
        const state=paused?'paused':w.to>w.from?'up':'down';
        return <li key={w.name} data-state={k>.02?state:'idle'}>
          <span className="kn-bid-name">{w.name}</span>
          <span className="kn-bid-bar" aria-hidden="true"><i style={{width:`${bid/10}%`}}/></span>
          <span className="kn-bid-value">{paused?'집행 중지':`${won(bid)}원`}</span>
          <span className="kn-bid-note" data-over={!paused&&cpa>goal?'':undefined}>{paused?`주문당 ${won(w.cpaFrom)}원`:`주문당 ${won(cpa)}원`}</span>
          <span className="kn-sr">{w.name}: 입찰가 {won(w.from)}원에서 {w.to?won(w.to)+'원으로 조정':'집행 중지'}, 주문당 광고비 {won(w.cpaFrom)}원{w.to?`에서 ${won(w.cpaTo)}원`:''}</span>
        </li>;
      })}
    </ol>
    <p className="kn-viz-caption">작동 방식을 설명하는 예시입니다. 이 화면에서 실제 입찰가는 바뀌지 않습니다.</p>
  </div>;
}

/* 03 — a search term and what it costs to appear for it. */
const searches=[
  {query:'무선 가습기',volume:18400,cpc:640,competition:'높음',fit:3},
  {query:'사무실 미니 가습기',volume:3900,cpc:410,competition:'중간',fit:4},
];
const CTR=.011;

export function CpcVisual(){
  const [root,t]=useLoop(11000);
  const half=t>=1?0:t<.5?0:1;
  const local=t>=1?1:(t%.5)/.5;
  const s=searches[half];
  const typed=local>=1?s.query.length:Math.round(clamp01(local/.3)*s.query.length);
  const shown=(at:number)=>local>=1||local>at;
  const clicks=Math.round(s.volume*CTR),spend=clicks*s.cpc;
  return <div className="kn-viz kn-viz-cpc" ref={root}>
    <div className="kn-cpc-search" aria-hidden="true">
      <span className="kn-cpc-icon"/>
      <span className="kn-cpc-query">{s.query.slice(0,typed)}<i className="kn-cpc-caret" data-on={typed<s.query.length?'':undefined}/></span>
    </div>
    <dl className="kn-cpc-rows" aria-label={`예시: "${s.query}" 검색어 분석`}>
      <div data-shown={shown(.36)}><dt>월간 검색수</dt><dd>{won(s.volume)}회</dd></div>
      <div data-shown={shown(.44)}><dt>클릭당 광고비</dt><dd>{won(s.cpc)}원</dd></div>
      <div data-shown={shown(.52)}><dt>경쟁도</dt><dd>{s.competition}</dd></div>
      <div data-shown={shown(.6)}><dt>상품 적합도</dt><dd><span className="kn-cpc-fit" aria-label={`5점 중 ${s.fit}점`}>{Array.from({length:5},(_,i)=><i key={i} data-on={i<s.fit?'':undefined}/>)}</span></dd></div>
      <div data-shown={shown(.68)} className="is-total"><dt>예상 월 광고비</dt><dd>{won(spend)}원<small>클릭률 {(CTR*100).toFixed(1)}% 가정 · 약 {won(clicks)}회 클릭</small></dd></div>
    </dl>
    <p className="kn-viz-caption">예시 값입니다. 실제 검색량과 광고비는 키워드 분석 도구에서 확인할 수 있습니다.</p>
  </div>;
}

export const visuals={roas:RoasVisual,bidding:BiddingVisual,cpc:CpcVisual} as const;
