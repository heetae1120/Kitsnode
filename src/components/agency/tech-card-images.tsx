/**
 * One still image per advertising service, in the drawing language of the product sketch:
 * thin ivory lines on black and a single orange element. Nothing moves; each image states
 * one idea. Where an image carries values they are examples and say so.
 */
const W=400,H=300;

function Sheet({children,label,note='예시 데이터'}:{children:React.ReactNode;label:string;note?:string}){
  return <svg className="kn-ti" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
    {children}
    <text className="kn-ti-note" x={W-16} y={H-14}>{note}</text>
  </svg>;
}

/* 01 — the 24 hours of a day as a dial; ROAS around it, and the profit left after ad spend. */
const MARGIN=.34;
const roas=[520,560,610,590,540,470,380,330,300,290,310,360,420,450,430,390,340,300,260,240,250,300,380,460];
export function RoasImage(){
  const cx=200,cy=146,R=104;
  // Rounded, so the server and the browser write the same coordinates.
  const round=(v:number)=>Math.round(v*100)/100;
  const polar=(h:number,r:number)=>{const a=(h/24)*Math.PI*2-Math.PI/2;return [round(cx+r*Math.cos(a)),round(cy+r*Math.sin(a))] as const;};
  const ring=(values:number[],f:(v:number)=>number)=>values.map((v,h)=>{const [x,y]=polar(h,f(v));return `${h?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)}`;}).join('')+'Z';
  const even=58; // radius of break-even
  return <Sheet label="예시: 24시간 다이얼 위에 시간대별 ROAS와 광고비를 뺀 이익을 표시한 그림. 안쪽 점선보다 작아지는 시간대는 이익이 손실로 바뀝니다.">
    <circle className="kn-ti-line is-faint" cx={cx} cy={cy} r={R}/>
    {Array.from({length:24},(_,h)=>{const major=h%6===0;const [x1,y1]=polar(h,R);const [x2,y2]=polar(h,R+(major?12:6));return <line key={h} className={major?'kn-ti-line':'kn-ti-line is-faint'} x1={x1} y1={y1} x2={x2} y2={y2}/>;})}
    {[0,6,12,18].map(h=>{const [x,y]=polar(h,R+24);return <text key={h} className="kn-ti-tick" x={x} y={y+4}>{String(h).padStart(2,'0')}</text>;})}
    <circle className="kn-ti-line is-dash" cx={cx} cy={cy} r={even}/>
    <path className="kn-ti-line" d={ring(roas,v=>40+(v-200)/450*58)}/>
    <path className="kn-ti-accent" d={ring(roas,v=>even+(MARGIN-100/v)*100*2.2)}/>
    <text className="kn-ti-center" x={cx} y={cy+5}>24H</text>
  </Sheet>;
}

/* 02 — bids on their rails moving to where the cost per order meets the goal. */
const rails=[{from:.82,to:.6},{from:.36,to:.52},{from:.74,to:.48},{from:.28,to:.44},{from:.92,to:null}];
export function BiddingImage(){
  const L=40,R=360,top=58,gap=40,goal=L+(R-L)*.52;
  return <Sheet label="예시: 키워드별 입찰가가 목표 효율 쪽으로 조정되고, 효율이 낮은 키워드는 집행을 멈추는 관계를 표현한 그림.">
    <rect className="kn-ti-band" x={goal-22} y={top-22} width={44} height={gap*rails.length+6}/>
    <line className="kn-ti-accent is-dash" x1={goal} x2={goal} y1={top-22} y2={top+gap*rails.length-16}/>
    <text className="kn-ti-tick" x={goal} y={top-30}>목표 효율</text>
    {rails.map((r,i)=>{
      const y=top+i*gap,x0=L+(R-L)*r.from,x1=r.to===null?null:L+(R-L)*r.to;
      return <g key={i}>
        <line className="kn-ti-line is-faint" x1={L} x2={R} y1={y} y2={y}/>
        <circle className="kn-ti-line" cx={x0} cy={y} r={4} data-hollow=""/>
        {x1!==null?<>
          <line className="kn-ti-line" x1={x0} x2={x1+(x1>x0?-8:8)} y1={y} y2={y}/>
          <path className="kn-ti-line" d={`M${x1+(x1>x0?-14:14)} ${y-4} L${x1+(x1>x0?-8:8)} ${y} L${x1+(x1>x0?-14:14)} ${y+4}`}/>
          <circle className="kn-ti-dot" cx={x1} cy={y} r={5}/>
        </>:<path className="kn-ti-line" d={`M${x0-5} ${y-5} L${x0+5} ${y+5} M${x0+5} ${y-5} L${x0-5} ${y+5}`}/>}
      </g>;
    })}
    <text className="kn-ti-tick is-start" x={L} y={top+gap*rails.length+2}>낮은 입찰가</text>
    <text className="kn-ti-tick is-end" x={R} y={top+gap*rails.length+2}>높은 입찰가</text>
  </Sheet>;
}

/* 03 — a search term and the keywords around it: size for demand, rings for competition. */
const keywords=[{name:'가습기 추천',x:120,y:198,r:20,rings:2},{name:'초음파 가습기',x:212,y:228,r:15,rings:3},{name:'미니 가습기',x:300,y:190,r:11,rings:1},{name:'사무실 가습기',x:330,y:120,r:8,rings:1}];
export function CpcImage(){
  return <Sheet label="예시: 검색어에서 연관 키워드로 이어지는 관계. 원의 크기는 검색 수요, 바깥 고리의 수는 키워드 경쟁도를 뜻합니다.">
    <rect className="kn-ti-line" x={36} y={42} width={206} height={42}/>
    <circle className="kn-ti-line" cx={58} cy={62} r={7}/><line className="kn-ti-line" x1={63} y1={67} x2={69} y2={73}/>
    <text className="kn-ti-query" x={80} y={69}>무선 가습기</text>
    <line className="kn-ti-accent" x1={186} x2={186} y1={52} y2={74}/>
    {keywords.map(k=><g key={k.name}>
      <path className="kn-ti-line is-faint" d={`M140 84 C 140 ${(84+k.y)/2}, ${k.x} ${(84+k.y)/2-10}, ${k.x} ${k.y-k.r}`}/>
      {Array.from({length:k.rings},(_,i)=><circle key={i} className="kn-ti-line is-faint" cx={k.x} cy={k.y} r={k.r+6+i*6}/>)}
      <circle className="kn-ti-line" cx={k.x} cy={k.y} r={k.r}/>
      <text className="kn-ti-label" x={k.x} y={k.y+k.r+k.rings*6+20}>{k.name}</text>
    </g>)}
    <circle className="kn-ti-dot" cx={140} cy={84} r={4}/>
  </Sheet>;
}

/* 04 — one sale divided: cost, platform fee, ad spend, and what is left. */
const parts=[{label:'원가',share:38,kind:'hatch'},{label:'수수료',share:11,kind:'dots'},{label:'광고비',share:27,kind:'lines'},{label:'남는 이익',share:24,kind:'profit'}] as const;
export function ProfitImage(){
  const x=150,w=100,top=34,h=228;
  let y=top;
  return <Sheet label="예시: 매출 100을 원가 38, 수수료 11, 광고비 27, 남는 이익 24로 나눈 그림." note="예시 비율">
    <defs>
      <pattern id="kn-ti-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" className="kn-ti-line is-faint"/></pattern>
      <pattern id="kn-ti-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1" className="kn-ti-fill-faint"/></pattern>
      <pattern id="kn-ti-lines" width="8" height="5" patternUnits="userSpaceOnUse"><line x1="0" y1="2.5" x2="8" y2="2.5" className="kn-ti-line is-faint"/></pattern>
    </defs>
    <text className="kn-ti-tick is-end" x={x-14} y={top+4}>매출 100</text>
    <path className="kn-ti-line is-faint" d={`M${x-8} ${top} H${x}`}/>
    {parts.map(p=>{
      const ph=h*p.share/100,y0=y;y+=ph;
      return <g key={p.label}>
        <rect className={p.kind==='profit'?'kn-ti-accent is-fill':'kn-ti-line'} x={x} y={y0} width={w} height={ph} style={p.kind==='profit'?undefined:{fill:`url(#kn-ti-${p.kind})`}}/>
        <path className={p.kind==='profit'?'kn-ti-accent':'kn-ti-line is-faint'} d={`M${x+w+8} ${y0+3} V${y-3} M${x+w+8} ${y0+ph/2} H${x+w+20}`}/>
        <text className={p.kind==='profit'?'kn-ti-label is-accent is-start':'kn-ti-label is-start'} x={x+w+26} y={y0+ph/2+4}>{p.label} {p.share}</text>
      </g>;
    })}
  </Sheet>;
}

export const serviceImages={roas:RoasImage,bidding:BiddingImage,cpc:CpcImage,profit:ProfitImage} as const;
