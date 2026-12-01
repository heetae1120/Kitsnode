"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {createTimeDial,SLICES,type DialFrame} from './time-dial';

/**
 * The player story is one day. It opens on the home hero's last frame (the morning sun),
 * follows the day as work ends and the night goes on, and returns to morning at the end.
 * Scroll drives a continuous time value across ten keys; between keys the graphic holds,
 * then moves through the middle of the interval with the hero's smoothstep, so motion and
 * rest alternate the same way they do on the home page.
 *
 * Keys: 0 whole day · 1 divided · 2 work ends · 3 continuous · 4 density ·
 *       5 discover · 6 decide · 7 respond · 8 grow · 9 morning.
 */
export const LAST_KEY=9;
/** Scroll per interval, in svh. The four values steps share a shorter rhythm. */
const SPANS=[48,82,82,82,82,56,56,56,82] as const;
const STAGE_SVH=100;
export const STORY_SVH=STAGE_SVH+SPANS.reduce((a,b)=>a+b,0);

type RGB=readonly [number,number,number];
type Tone={bg:RGB;bg2:RGB;ink:RGB;sub:RGB;line:RGB;tone1:RGB;tone2:RGB;dim:RGB;lineC:RGB;core:RGB;edge:RGB;sweep:RGB;halo:RGB;haloAmount:number;room:RGB;roomAmount:number};

/* The hero's own keys, reused: morning, first light, deep dawn and night. Nothing new is mixed in. */
const morning:Tone={bg:[245,241,232],bg2:[252,251,247],ink:[23,23,23],sub:[94,90,81],line:[216,211,200],
  tone1:[226,220,207],tone2:[200,193,180],dim:[235,231,221],lineC:[200,193,180],core:[252,236,200],edge:[240,180,94],sweep:[243,196,111],
  halo:[243,190,112],haloAmount:.36,room:[243,196,111],roomAmount:.3};
const firstLight:Tone={bg:[208,191,195],bg2:[196,183,192],ink:[37,37,53],sub:[70,64,80],line:[184,168,174],
  tone1:[232,214,206],tone2:[139,126,142],dim:[200,184,189],lineC:[176,158,166],core:[253,240,224],edge:[241,194,159],sweep:[252,236,200],
  halo:[241,194,159],haloAmount:.22,room:[241,194,159],roomAmount:.28};
const deepDawn:Tone={bg:[48,57,81],bg2:[56,66,93],ink:[244,241,234],sub:[202,207,225],line:[82,91,118],
  tone1:[196,203,224],tone2:[160,170,198],dim:[62,71,97],lineC:[44,52,76],core:[250,236,205],edge:[236,178,96],sweep:[243,196,111],
  halo:[182,191,216],haloAmount:.06,room:[182,191,216],roomAmount:.12};
const night:Tone={bg:[24,28,45],bg2:[49,58,86],ink:[245,241,232],sub:[184,190,212],line:[58,65,94],
  tone1:[178,188,212],tone2:[122,134,166],dim:[40,46,70],lineC:[30,35,56],core:[250,236,205],edge:[236,178,96],sweep:[243,196,111],
  halo:[170,181,208],haloAmount:.05,room:[170,181,208],roomAmount:.1};
const between=(a:Tone,b:Tone,t:number):Tone=>{
  const m=(x:readonly number[],y:readonly number[])=>x.map((v,i)=>v+(y[i]-v)*t) as unknown as RGB;
  return {bg:m(a.bg,b.bg),bg2:m(a.bg2,b.bg2),ink:a.ink,sub:a.sub,line:m(a.line,b.line),tone1:m(a.tone1,b.tone1),tone2:m(a.tone2,b.tone2),dim:m(a.dim,b.dim),lineC:m(a.lineC,b.lineC),core:m(a.core,b.core),edge:m(a.edge,b.edge),sweep:m(a.sweep,b.sweep),halo:m(a.halo,b.halo),haloAmount:a.haloAmount+(b.haloAmount-a.haloAmount)*t,room:m(a.room,b.room),roomAmount:a.roomAmount+(b.roomAmount-a.roomAmount)*t};
};
/* Evening as work ends uses the first-light colours: dusk and dawn share the sky. */
const tones:readonly Tone[]=[morning,morning,firstLight,night,deepDawn,firstLight,between(firstLight,morning,.34),between(firstLight,morning,.67),morning,morning];

/* Slices, in turns clockwise from twelve o'clock. */
const even=(n:number,from:number,to:number)=>Array.from({length:n},(_,i)=>from+(to-from)*i/n);
// Uneven shares of one day: many brands, one narrow gold share.
const shares=[.105,.06,.13,.075,.035,.11,.085,.07,.12,.055,.09,.065];
const divided=[0,...shares.map((_,i)=>shares.slice(0,i+1).reduce((a,b)=>a+b,0))];
divided[SLICES]=1;
// Working hours as one block on the side away from the copy; the rest of the day in narrow slices.
const workday=[...even(2,0,.125),.125,...even(9,.5,1),1];
const ones=Array(SLICES).fill(1);
const zeros=Array(SLICES).fill(0);
const WINDOW=2; // the working-hours slice in the workday layout

type Shape={inner:number;gap:number;rotation:number;bounds:number[];presence:number[];gold:number[];value:number[];sun:number;fill:number;grooves:number;grooveAmount:number;growth:number;sweepAmount:number;sweepLength:number;freeze:number;twin:number;twinGrooves:number};
const values=[0,.55,1,.3,0,.8,.15,.65,.25,.9,.4,.7];
const shapes:readonly Shape[]=[
  // 0 · the hero's sun, whole
  {inner:0,gap:0,rotation:0,bounds:divided,presence:ones,gold:zeros,value:zeros,sun:1,fill:0,grooves:1,grooveAmount:0,growth:0,sweepAmount:0,sweepLength:.2,freeze:0,twin:0,twinGrooves:1},
  // 1 · divided among many; one narrow share is yours
  {inner:.075,gap:14,rotation:0,bounds:divided,presence:ones,gold:zeros.map((_,i)=>i===4?1:0),value:values.map(v=>v*.6),sun:.42,fill:0,grooves:1,grooveAmount:0,growth:0,sweepAmount:0,sweepLength:.2,freeze:0,twin:0,twinGrooves:1},
  // 2 · working hours hold still; the rest of the day keeps moving
  {inner:.075,gap:10,rotation:0,bounds:workday,presence:ones.map((_,i)=>i===WINDOW?1:.34),gold:zeros,value:ones.map((_,i)=>i===WINDOW?1:.15),sun:0,fill:0,grooves:1,grooveAmount:0,growth:0,sweepAmount:.95,sweepLength:.22,freeze:1,twin:0,twinGrooves:1},
  // 3 · reconnected into one continuous ring around the page
  {inner:.9,gap:0,rotation:0,bounds:workday,presence:ones,gold:zeros,value:zeros,sun:0,fill:0,grooves:3,grooveAmount:.5,growth:0,sweepAmount:.75,sweepLength:.3,freeze:0,twin:0,twinGrooves:1},
  // 4 · the same day, two densities: working hours alone, and the whole day closely kept
  {inner:.66,gap:7,rotation:0,bounds:workday,presence:ones.map((_,i)=>i===WINDOW?1:.0),gold:zeros,value:ones.map(()=>.2),sun:0,fill:0,grooves:1,grooveAmount:0,growth:0,sweepAmount:0,sweepLength:.2,freeze:1,twin:1,twinGrooves:11},
  // 5 · discover: a slow light reads the whole dial
  {inner:.62,gap:0,rotation:0,bounds:divided,presence:ones,gold:zeros,value:values.map(v=>v*.35),sun:0,fill:0,grooves:9,grooveAmount:.55,growth:0,sweepAmount:.9,sweepLength:.55,freeze:0,twin:0,twinGrooves:11},
  // 6 · decide: what is not needed falls away, what is needed stays
  {inner:.62,gap:9,rotation:0,bounds:divided,presence:[1,.08,1,.08,1,1,.08,.08,1,.08,1,.08],gold:zeros.map((_,i)=>i===4?1:0),value:values.map(v=>v*.35),sun:0,fill:0,grooves:9,grooveAmount:.55,growth:0,sweepAmount:.12,sweepLength:.2,freeze:0,twin:0,twinGrooves:11},
  // 7 · respond: the kept shares turn towards the next direction and are invested in
  {inner:.62,gap:6,rotation:.125,bounds:divided,presence:[1,.08,1,.08,1,1,.08,.08,1,.08,1,.08],gold:[0,0,1,0,1,1,0,0,0,0,0,0],value:values.map(v=>v*.35),sun:0,fill:0,grooves:9,grooveAmount:.55,growth:0,sweepAmount:.25,sweepLength:.15,freeze:0,twin:0,twinGrooves:11},
  // 8 · grow: whole again, and wider
  {inner:.62,gap:0,rotation:.125,bounds:divided,presence:ones,gold:zeros,value:zeros,sun:.25,fill:0,grooves:9,grooveAmount:.45,growth:1,sweepAmount:0,sweepLength:.2,freeze:0,twin:0,twinGrooves:11},
  // 9 · morning: the dial resolves into a lit disc that keeps its rings
  {inner:.62,gap:0,rotation:.125,bounds:divided,presence:ones,gold:zeros,value:zeros,sun:.9,fill:1,grooves:9,grooveAmount:.16,growth:1,sweepAmount:0,sweepLength:.2,freeze:0,twin:0,twinGrooves:11},
];

type Place={x:number;y:number;r:number;tx?:number;ty?:number};
/** Where the dial sits, as fractions of the stage; r is a fraction of the stage's short measure. */
function places(width:number,height:number):Place[]{
  const phone=width<760;
  // Key 0 is exactly where the hero leaves its sun (same ellipse, end of the path).
  const angle=-20*Math.PI/180;
  const heroX=.5+(phone?.5:.46)*Math.cos(angle),heroY=(phone?.27:.55)-(phone?.2:.58)*Math.sin(angle);
  const heroR=phone?.4*Math.min(width*1.25,height*.62)/width:.4*Math.min(width*.72,height)/Math.min(height,width*.62);
  return phone?[
    {x:heroX,y:heroY,r:heroR},{x:.6,y:.29,r:.44},{x:.6,y:.29,r:.44},{x:.62,y:.27,r:.66},
    {x:.27,y:.3,r:.205,tx:.73,ty:.3},{x:.58,y:.29,r:.4},{x:.58,y:.29,r:.4},{x:.58,y:.29,r:.4},{x:.58,y:.29,r:.4},{x:.7,y:.29,r:.46},
  ]:[
    {x:heroX,y:heroY,r:heroR},{x:.71,y:.55,r:.43},{x:.78,y:.54,r:.42},{x:.83,y:.5,r:.6},
    {x:.555,y:.58,r:.205,tx:.81,ty:.58},{x:.735,y:.54,r:.34},{x:.735,y:.54,r:.34},{x:.735,y:.54,r:.34},{x:.735,y:.54,r:.34},{x:.79,y:.6,r:.42},
  ];
}

const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const smooth=(t:number,from=.3,to=.7)=>{const x=Math.min(1,Math.max(0,(t-from)/(to-from)));return x*x*(3-2*x);};
const lerp=(a:readonly number[],b:readonly number[],t:number)=>a.map((v,i)=>mix(v,b[i],t));
const rgb=(c:readonly number[])=>`rgb(${c.slice(0,3).map(Math.round).join(' ')})`;
const dark=(c:readonly number[])=>c[0]<128;

/** Paints the stage for a time value between 0 and LAST_KEY; returns the dial frame. */
function paint(root:HTMLElement,time:number,width:number,height:number,reduced:boolean):DialFrame{
  const i=Math.min(LAST_KEY-1,Math.floor(time));
  const a=tones[i],b=tones[i+1],sa=shapes[i],sb=shapes[i+1];
  const flips=dark(a.bg)!==dark(b.bg);
  const raw=reduced?Math.round(time-i):time-i;
  const t=flips?smooth(raw,.4,.6):smooth(raw);
  const textT=flips?(raw<.5?0:1):0;
  const ink=textT?b.ink:a.ink,sub=textT?b.sub:a.sub;
  const set=(name:string,value:string)=>root.style.setProperty(name,value);
  set('--ps-bg',rgb(lerp(a.bg,b.bg,t)));
  set('--ps-bg2',rgb(lerp(a.bg2,b.bg2,t)));
  set('--ps-ink',rgb(t>=1?b.ink:ink));
  set('--ps-sub',rgb(t>=1?b.sub:sub));
  set('--ps-line',rgb(lerp(a.line,b.line,t)));
  set('--ps-dark',dark(t>=1||textT?b.bg:a.bg)?'1':'0');
  const pl=places(width,height),pa=pl[i],pb=pl[i+1];
  const short=width<760?width:Math.min(height,width*.62);
  // Shrinking comes before travelling and growing after it, so the dial never sweeps across the copy.
  const shrinking=pb.r<pa.r;
  const tr=reduced?t:smooth(raw,shrinking?.26:.42,shrinking?.56:.72),tp=reduced?t:smooth(raw,shrinking?.42:.28,shrinking?.72:.58);
  const x=mix(pa.x,pb.x,tp)*width,y=mix(pa.y,pb.y,tp)*height,radius=mix(pa.r,pb.r,tr)*short;
  // The twin leaves from the dial's own centre and returns into it.
  const tax=pa.tx??pa.x,tay=pa.ty??pa.y,tbx=pb.tx??pb.x,tby=pb.ty??pb.y;
  set('--ps-cx',x.toFixed(1)+'px');set('--ps-cy',y.toFixed(1)+'px');set('--ps-r',radius.toFixed(1)+'px');
  const s=(k:keyof Shape)=>mix(sa[k] as number,sb[k] as number,t);
  // The light that travels keeps moving with the page even while the rest holds still.
  const sweep=.49+Math.max(0,time-1.15)*.34;
  const tone=lerp(a.tone1,b.tone1,t),tone2=lerp(a.tone2,b.tone2,t);
  return {
    x,y,radius,inner:s('inner'),gap:s('gap'),rotation:s('rotation'),
    bounds:lerp(sa.bounds,sb.bounds,t),presence:lerp(sa.presence,sb.presence,t),gold:lerp(sa.gold,sb.gold,t),value:lerp(sa.value,sb.value,t),
    sun:s('sun'),fill:s('fill'),grooves:Math.round(s('grooves')),grooveAmount:s('grooveAmount'),growth:s('growth'),
    sweep,sweepAmount:reduced?0:s('sweepAmount'),sweepLength:s('sweepLength'),
    windowStart:.125,windowEnd:.5,freeze:s('freeze'),
    light:[-.55,.45],
    twin:s('twin'),twinX:mix(tax,tbx,tp)*width,twinY:mix(tay,tby,tp)*height,twinGrooves:Math.round(s('twinGrooves')),
    tone1:tone,tone2,goldColour:[243,196,111],dim:lerp(a.dim,b.dim,t),line:lerp(a.lineC,b.lineC,t),
    core:lerp(a.core,b.core,t),edge:lerp(a.edge,b.edge,t),sweepColour:lerp(a.sweep,b.sweep,t),
    halo:lerp(a.halo,b.halo,t),haloAmount:mix(a.haloAmount,b.haloAmount,t)*(s('sun')*.7+.3),
    room:lerp(a.room,b.room,t),roomAmount:mix(a.roomAmount,b.roomAmount,t)*(s('sun')*.75+.25),
  };
}

/** Chapter (0–5) for a time value; chapter 4 holds the four value steps. */
export function chapterOf(time:number){return time<1.5?0:time<2.5?1:time<3.5?2:time<4.5?3:time<8.5?4:5;}

export function usePlayerStory(){
  const section=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [state,setState]=useState({chapter:0,key:0,value:0,quiet:false,upcoming:false,webgl:true});

  /** Scroll offset of a key: the interval lengths are not equal. */
  const keyTop=useCallback((key:number)=>{
    const el=section.current;
    if(!el)return 0;
    const top=el.getBoundingClientRect().top+window.scrollY;
    const unit=(el.offsetHeight-window.innerHeight)/SPANS.reduce((a,b)=>a+b,0);
    return top+SPANS.slice(0,key).reduce((a,b)=>a+b,0)*unit;
  },[]);
  /** One scene is one key: the places where the graphic comes to rest. */
  const showScene=useCallback((next:number)=>{
    const key=Math.min(LAST_KEY,Math.max(0,next));
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({top:Math.ceil(keyTop(key)),behavior:reduced?'instant':'smooth'});
  },[keyTop]);
  const current=useRef(0);
  current.current=state.key;
  const step=useCallback((direction:number)=>showScene(current.current+direction),[showScene]);

  useEffect(()=>{
    const el=section.current,host=stage.current;
    if(!el||!host)return;
    const root=host;
    // The header above the story follows the same time of day.
    const page=host.closest<HTMLElement>('[data-kn-player]');
    const canvas=host.querySelector<HTMLCanvasElement>('.kn-ps-canvas');
    const dial=canvas?createTimeDial(canvas):null;
    if(!dial)setState(s=>({...s,webgl:false}));
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame=0;
    function timeAt(){
      const range=Math.max(1,el!.offsetHeight-window.innerHeight);
      const travelled=Math.min(1,Math.max(0,-el!.getBoundingClientRect().top/range))*SPANS.reduce((a,b)=>a+b,0);
      let rest=travelled,time=0;
      for(const span of SPANS){if(rest>=span){rest-=span;time++;}else{time+=rest/span;rest=0;break;}}
      return Math.min(LAST_KEY,time);
    }
    function update(){
      frame=0;
      const time=timeAt();
      const width=host!.clientWidth||window.innerWidth,height=host!.clientHeight||window.innerHeight;
      const body=paint(root,time,width,height,motion.matches);
      if(page)for(const name of ['--ps-bg','--ps-ink','--ps-line'])page.style.setProperty(name,root.style.getPropertyValue(name));
      dial?.draw(body);
      const chapter=chapterOf(time);
      const key=Math.round(time);
      const value=Math.min(3,Math.max(0,Math.round(time-5)));
      // While the room turns between dark and light no text colour reads on both, so the
      // outgoing copy leaves before the change and the next copy arrives after it (as on the hero).
      const i=Math.min(LAST_KEY-1,Math.floor(time));
      const quiet=dark(tones[i].bg)!==dark(tones[i+1].bg)&&Math.abs(time-i-.5)<.09;
      const upcoming=quiet&&time-i<.5;
      setState(p=>p.chapter===chapter&&p.key===key&&p.value===value&&p.quiet===quiet&&p.upcoming===upcoming?p:{...p,chapter,key,value,quiet,upcoming});
    }
    // Wheel: one gesture moves one scene, exactly as on the home hero. Wheel events that
    // follow within 180ms belong to the same gesture; a new gesture during the smooth
    // scroll counts from the scene already requested. Outside the story the page scrolls normally.
    let lastWheel=-Infinity;
    let ownsGesture=false;
    let wheelTarget:number|undefined;
    let requestedAt=-Infinity;
    function onWheel(event:WheelEvent){
      if(event.ctrlKey||event.defaultPrevented||Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      const now=performance.now();
      const continuing=now-lastWheel<180;
      lastWheel=now;
      if(continuing){
        if(ownsGesture)event.preventDefault();
        return;
      }
      ownsGesture=false;
      const y=window.scrollY;
      // The story starts under the header, so the top of the page counts as its first scene.
      if(y>Math.ceil(keyTop(LAST_KEY))||(y<keyTop(0)-2&&event.deltaY<0))return;
      const scene=wheelTarget!==undefined&&now-requestedAt<700&&Math.abs(y-keyTop(wheelTarget))>2
        ?wheelTarget:current.current;
      const next=scene+Math.sign(event.deltaY);
      if(next<0||next>LAST_KEY){
        if(Math.abs(y-keyTop(scene))<=2)return;
        event.preventDefault();
        ownsGesture=true;
        showScene(scene);
        return;
      }
      event.preventDefault();
      ownsGesture=true;
      wheelTarget=next;
      requestedAt=now;
      showScene(next);
    }
    const request=()=>{if(!frame)frame=requestAnimationFrame(update);};
    const resize=()=>{dial?.resize();request();};
    update();
    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',resize);
    motion.addEventListener('change',request);
    return ()=>{
      cancelAnimationFrame(frame);
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('scroll',request);
      window.removeEventListener('resize',resize);
      motion.removeEventListener('change',request);
      dial?.dispose();
      if(page)for(const name of ['--ps-bg','--ps-ink','--ps-line'])page.style.removeProperty(name);
    };
  },[keyTop,showScene]);

  return {section,stage,...state,showScene,step};
}
