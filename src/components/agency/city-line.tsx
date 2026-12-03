/**
 * The city at the foot of the hero, drawn in code. Two rows of buildings (far and near)
 * take their tones from the time of day; their windows are grouped into ten buckets that
 * light one after another as --kn-city-lit rises in the evening and go dark by midday.
 * A thin band of traffic runs along the street. Everything is generated once from a fixed
 * seed, so the skyline is the same on every visit and on the server.
 */
const WIDTH=1600,HEIGHT=320,BUCKETS=10;

function seeded(seed:number){
  let value=seed;
  return ()=>{value=(value*16807)%2147483647;return (value-1)/2147483646;};
}

type Building={x:number;w:number;h:number};
type Window={x:number;y:number;w:number;h:number;bucket:number};

function row(seed:number,minH:number,maxH:number,minW:number,maxW:number){
  const random=seeded(seed);
  const buildings:Building[]=[];
  let x=-20;
  while(x<WIDTH+20){
    const w=minW+random()*(maxW-minW);
    // A few towers stand clear of the rest; most of the row stays low and even.
    const tall=random()<.16;
    const h=tall?maxH*(.82+random()*.18):minH+random()*(maxH-minH)*.62;
    buildings.push({x:Math.round(x),w:Math.round(w),h:Math.round(h)});
    x+=w+(random()<.3?6+random()*14:1);
  }
  return buildings;
}

function windowsFor(buildings:Building[],seed:number,size:number,gap:number){
  const random=seeded(seed);
  const windows:Window[]=[];
  for(const b of buildings){
    if(b.w<size*3)continue;
    const cols=Math.floor((b.w-gap)/(size+gap)),rows=Math.floor((b.h-gap*2)/(size*1.6+gap));
    const left=b.x+(b.w-cols*(size+gap)+gap)/2;
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
      // Not every bay has a window that is ever lit.
      if(random()<.38)continue;
      windows.push({x:Math.round(left+c*(size+gap)),y:Math.round(HEIGHT-b.h+gap+r*(size*1.6+gap)),w:size,h:Math.round(size*1.6),bucket:Math.floor(random()*BUCKETS)});
    }
  }
  return windows;
}

const far=row(7,90,250,40,96);
const near=row(19,40,190,52,140);
const farWindows=windowsFor(far,11,4,7);
const nearWindows=windowsFor(near,23,5,8);

const skyline=(buildings:Building[])=>buildings.map(b=>`M${b.x} ${HEIGHT}V${HEIGHT-b.h}H${b.x+b.w}V${HEIGHT}Z`).join('');
const lit=(windows:Window[],bucket:number)=>windows.filter(w=>w.bucket===bucket).map(w=>`M${w.x} ${w.y}h${w.w}v${w.h}h${-w.w}Z`).join('');

export function CityLine(){
  return <div className="kn-city" aria-hidden="true">
    <svg className="kn-city-far" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMax slice" focusable="false">
      <path className="kn-city-mass" d={skyline(far)}/>
      {Array.from({length:BUCKETS},(_,k)=><path key={k} className="kn-city-windows" style={{'--bucket':k} as React.CSSProperties} d={lit(farWindows,k)}/>)}
    </svg>
    <svg className="kn-city-near" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMax slice" focusable="false">
      <path className="kn-city-mass" d={skyline(near)}/>
      {Array.from({length:BUCKETS},(_,k)=><path key={k} className="kn-city-windows" style={{'--bucket':k} as React.CSSProperties} d={lit(nearWindows,k)}/>)}
      <line className="kn-city-street" x1="0" x2={WIDTH} y1={HEIGHT-1} y2={HEIGHT-1}/>
      <line className="kn-city-traffic is-head" x1="0" x2={WIDTH} y1={HEIGHT-7} y2={HEIGHT-7}/>
      <line className="kn-city-traffic is-tail" x1="0" x2={WIDTH} y1={HEIGHT-4} y2={HEIGHT-4}/>
    </svg>
  </div>;
}
