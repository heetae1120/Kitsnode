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
  // A scene change runs the whole transition: the graphic and the room change from the
  // first frame to the last. Between dark and light the room turns in the middle third,
  // while no copy is shown.
  const t=flips?smooth(raw,.32,.68):smooth(raw,.06,.94);
  const textT=flips?(raw<.5?0:1):0;
  const ink=textT?b.ink:a.ink,sub=textT?b.sub:a.sub;
  const set=(name:string,value:string)=>root.style.setProperty(name,value);
  set('--ps-bg',rgb(lerp(a.bg,b.bg,t)));
  set('--ps-bg2',rgb(lerp(a.bg2,b.bg2,t)));
  set('--ps-ink',rgb(t>=1?b.ink:ink));
  set('--ps-sub',rgb(t>=1?b.sub:sub));
  set('--ps-line',rgb(lerp(a.line,b.line,t)));
  const pl=places(width,height),pa=pl[i],pb=pl[i+1];
  const short=width<760?width:Math.min(height,width*.62);
  // Shrinking comes before travelling and growing after it, so the dial never sweeps across the copy.
  const shrinking=pb.r<pa.r;
  const tr=reduced?t:smooth(raw,shrinking?.04:.4,shrinking?.6:.96),tp=reduced?t:smooth(raw,shrinking?.4:.04,shrinking?.96:.6);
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
const valueOf=(time:number)=>Math.min(3,Math.max(0,Math.round(time-5)));

/**
 * Scene transitions. One deliberate gesture (wheel, swipe, key) moves exactly one scene.
 * The page is never locked: the controller only cancels the events it uses and drives the
 * scroll position itself, so the scrollbar, zoom and assistive scrolling keep working and
 * nothing is left behind when the page is left.
 *
 * Timing follows the home hero: its scene change scrolls with the browser's ease curve and
 * its copy leaves in .42s and arrives in .9s with 70ms between lines. Here the scroll is
 * driven for a fixed TRANSITION_MS with the same ease, so every scene takes the same time
 * whatever the distance; the copy leaves at once and the next copy starts at ENTER_AT.
 */
const TRANSITION_MS=950;
const ENTER_AT=.55;
/** A gap this long between wheel events starts a new gesture (the hero's value). */
const GESTURE_GAP_MS=180;
/** After a transition, wheel events still arriving within this time are the old gesture's inertia. */
const SETTLE_MS=140;
const SWIPE_PX=42;

/** A CSS cubic-bezier timing function. */
function bezier(x1:number,y1:number,x2:number,y2:number){
  const cx=3*x1,bx=3*(x2-x1)-cx,ax=1-cx-bx,cy=3*y1,by=3*(y2-y1)-cy,ay=1-cy-by;
  const sx=(t:number)=>((ax*t+bx)*t+cx)*t,sy=(t:number)=>((ay*t+by)*t+cy)*t,dx=(t:number)=>(3*ax*t+2*bx)*t+cx;
  return (x:number)=>{
    if(x<=0)return 0;if(x>=1)return 1;
    let t=x;
    for(let n=0;n<8;n++){const e=sx(t)-x;if(Math.abs(e)<1e-5)break;const d=dx(t);if(Math.abs(d)<1e-6)break;t-=e/d;}
    // Fall back to bisection if Newton's method left the interval.
    if(t<0||t>1||Math.abs(sx(t)-x)>1e-3){let lo=0,hi=1;t=x;for(let n=0;n<30;n++){if(sx(t)<x)lo=t;else hi=t;t=(lo+hi)/2;}}
    return sy(t);
  };
}
/** CSS 'ease', the curve of the hero's smooth scroll. */
const ease=bezier(.25,.1,.25,1);

type Transition={from:number;to:number;fromY:number;toY:number;start:number;progress:number;lastY:number};

export function usePlayerStory(){
  const section=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [state,setState]=useState({chapter:0,key:0,value:0,quiet:false,upcoming:false,webgl:true,moving:false,wordQuiet:false});

  /** Scroll offset of a key: the interval lengths are not equal. */
  const keyTop=useCallback((key:number)=>{
    const el=section.current;
    if(!el)return 0;
    const top=el.getBoundingClientRect().top+window.scrollY;
    const unit=(el.offsetHeight-window.innerHeight)/SPANS.reduce((a,b)=>a+b,0);
    return top+SPANS.slice(0,key).reduce((a,b)=>a+b,0)*unit;
  },[]);
  // The controller lives in the effect; the arrow buttons reach it through this ref.
  const go=useRef<(key:number)=>void>(()=>{});
  const current=useRef(0);
  current.current=state.key;
  const showScene=useCallback((key:number)=>go.current(key),[]);
  const step=useCallback((direction:number)=>go.current(current.current+direction),[]);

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
    let transition:Transition|null=null;
    let settledAt=-Infinity;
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
      let chapter=chapterOf(time),value=valueOf(time),quiet:boolean,upcoming:boolean,wordQuiet=false;
      if(transition){
        // During a scene change the outgoing copy leaves at once; the next copy arrives
        // from ENTER_AT, while the graphic is still settling.
        const target=transition.to;
        const entering=transition.progress>=ENTER_AT;
        chapter=entering?chapterOf(target):chapterOf(transition.from);
        value=entering?valueOf(target):valueOf(transition.from);
        quiet=!entering;
        upcoming=!entering&&target<transition.from;
        // Within one chapter the copy stays; in the value chapter only the word changes.
        if(chapterOf(target)===chapterOf(transition.from)){quiet=false;chapter=chapterOf(target);wordQuiet=chapter===4&&!entering;}
      }else{
        // Scrollbar or keyboard-less scrolling: the hero's rule, quiet only while the room turns.
        const i=Math.min(LAST_KEY-1,Math.floor(time));
        quiet=dark(tones[i].bg)!==dark(tones[i+1].bg)&&Math.abs(time-i-.5)<.09;
        upcoming=quiet&&time-i<.5;
      }
      const key=transition?transition.to:Math.round(time);
      const moving=Boolean(transition);
      setState(p=>p.chapter===chapter&&p.key===key&&p.value===value&&p.quiet===quiet&&p.upcoming===upcoming&&p.moving===moving&&p.wordQuiet===wordQuiet?p:{...p,chapter,key,value,quiet,upcoming,moving,wordQuiet});
    }
    // While a transition runs it paints every frame itself; scroll events add nothing.
    const request=()=>{if(!frame&&!transition)frame=requestAnimationFrame(update);};

    let tick=0;
    function finish(){
      cancelAnimationFrame(tick);tick=0;
      transition=null;settledAt=performance.now();
      request();
    }
    function run(now:number){
      const tr=transition;
      if(!tr)return;
      // Anything else moving the page (the scrollbar, a find-in-page jump) ends the transition.
      if(Math.abs(window.scrollY-tr.lastY)>3){finish();return;}
      const p=Math.min(1,(now-tr.start)/TRANSITION_MS);
      tr.progress=p;
      tr.lastY=Math.round(tr.fromY+(tr.toY-tr.fromY)*ease(p));
      window.scrollTo({top:tr.lastY,behavior:'instant'});
      update();
      if(p<1)tick=requestAnimationFrame(run);else finish();
    }
    function goTo(next:number){
      const to=Math.min(LAST_KEY,Math.max(0,next));
      if(transition)return; // one scene at a time: no request is taken until this one has settled
      const fromY=window.scrollY,toY=Math.ceil(keyTop(to));
      if(Math.abs(toY-fromY)<=2)return;
      const from=Math.round(timeAt());
      if(motion.matches){window.scrollTo({top:toY,behavior:'instant'});settledAt=performance.now();return;}
      transition={from,to,fromY,toY,start:performance.now(),progress:0,lastY:fromY};
      update();
      tick=requestAnimationFrame(run);
    }
    go.current=goTo;

    /** Inside the story: from the top of the page to its last scene. */
    const inStory=(direction:number)=>{
      const y=window.scrollY;
      if(y>Math.ceil(keyTop(LAST_KEY))+2)return false;
      // The story starts under the header, so the top of the page counts as its first scene.
      if(y<keyTop(0)-2&&direction<0)return false;
      return true;
    };
    /** The scene a gesture starts from, or null when the page should simply scroll on. */
    function nextFor(direction:number){
      const y=window.scrollY;
      const scene=Math.round(timeAt());
      const next=scene+direction;
      // At either end the gesture leaves the story: to the top of the page, or on to the footer.
      if(next<0||next>LAST_KEY)return Math.abs(y-keyTop(scene))<=2?null:scene;
      return next;
    }

    // Wheel. Events less than GESTURE_GAP_MS apart are one gesture (the hero's rule), so a
    // fast spin of a wheel or a trackpad's inertia counts once. Inertia still arriving just
    // after a transition settles is ignored; a fresh flick during that tail (a sudden rise in
    // speed) counts as a new gesture.
    let lastWheel=-Infinity,lastDelta=0,ownsGesture=false;
    function onWheel(event:WheelEvent){
      if(event.ctrlKey||event.defaultPrevented||Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      const now=performance.now();
      const delta=Math.abs(event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?window.innerHeight:1));
      const continuing=now-lastWheel<GESTURE_GAP_MS;
      const rising=continuing&&!transition&&now-settledAt>SETTLE_MS&&delta>=24&&delta>lastDelta*2.2;
      lastWheel=now;lastDelta=delta;
      if(continuing&&!rising){if(ownsGesture)event.preventDefault();return;}
      ownsGesture=false;
      const direction=Math.sign(event.deltaY);
      if(!inStory(direction))return;
      if(transition){event.preventDefault();ownsGesture=true;return;}
      const next=nextFor(direction);
      if(next===null)return;
      event.preventDefault();
      ownsGesture=true;
      goTo(next);
    }

    // Touch: one deliberate vertical swipe moves one scene. Pinch and two-finger gestures are
    // left to the browser, and so is a swipe that leaves the story at either end.
    let touchY:number|null=null,touchX=0,touchOwned=false,touchDecided=false;
    function onTouchStart(event:TouchEvent){
      if(event.touches.length!==1){touchY=null;return;}
      touchY=event.touches[0].clientY;touchX=event.touches[0].clientX;touchOwned=false;touchDecided=false;
    }
    function onTouchMove(event:TouchEvent){
      if(touchY===null||event.touches.length!==1)return;
      const dy=touchY-event.touches[0].clientY,dx=touchX-event.touches[0].clientX;
      if(!touchDecided){
        if(Math.abs(dy)<6&&Math.abs(dx)<6)return;
        touchDecided=true;
        const direction=Math.sign(dy);
        touchOwned=Math.abs(dy)>Math.abs(dx)&&inStory(direction)&&(transition!==null||nextFor(direction)!==null);
      }
      if(touchOwned&&event.cancelable)event.preventDefault();
    }
    function onTouchEnd(event:TouchEvent){
      if(touchY===null||!touchOwned){touchY=null;return;}
      const dy=touchY-event.changedTouches[0].clientY;
      touchY=null;
      if(Math.abs(dy)<SWIPE_PX||transition)return;
      const next=nextFor(Math.sign(dy));
      if(next!==null)goTo(next);
    }

    // Keyboard: arrows, Page Up/Down and Space step scenes, unless focus is in a field or
    // on a control that uses the key itself.
    function onKey(event:KeyboardEvent){
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey)return;
      const target=event.target as HTMLElement|null;
      if(target&&(target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))return;
      const space=event.key===' ';
      if(space&&target&&/^(BUTTON|A|SUMMARY)$/.test(target.tagName))return;
      const direction=event.key==='ArrowDown'||event.key==='PageDown'||(space&&!event.shiftKey)?1
        :event.key==='ArrowUp'||event.key==='PageUp'||(space&&event.shiftKey)?-1:0;
      if(!direction||!inStory(direction))return;
      if(transition){event.preventDefault();return;}
      const next=nextFor(direction);
      if(next===null)return;
      event.preventDefault();
      goTo(next);
    }

    // The stage starts under the header (as the hero's stage starts under its masthead), so the
    // first scene is the top of the page and the copy is measured against the visible area.
    const header=page?.querySelector<HTMLElement>('.ds-header');
    const measureHeader=()=>{if(header)root.closest<HTMLElement>('.kn-ps')?.style.setProperty('--ps-header',header.offsetHeight+'px');};
    measureHeader();
    const resize=()=>{measureHeader();dial?.resize();request();};
    update();
    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('touchstart',onTouchStart,{passive:true});
    window.addEventListener('touchmove',onTouchMove,{passive:false});
    window.addEventListener('touchend',onTouchEnd,{passive:true});
    window.addEventListener('touchcancel',onTouchEnd,{passive:true});
    window.addEventListener('keydown',onKey);
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',resize);
    motion.addEventListener('change',request);
    return ()=>{
      cancelAnimationFrame(frame);cancelAnimationFrame(tick);
      transition=null;go.current=()=>{};
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('touchstart',onTouchStart);
      window.removeEventListener('touchmove',onTouchMove);
      window.removeEventListener('touchend',onTouchEnd);
      window.removeEventListener('touchcancel',onTouchEnd);
      window.removeEventListener('keydown',onKey);
      window.removeEventListener('scroll',request);
      window.removeEventListener('resize',resize);
      motion.removeEventListener('change',request);
      dial?.dispose();
      if(page)for(const name of ['--ps-bg','--ps-ink','--ps-line'])page.style.removeProperty(name);
    };
  },[keyTop]);

  return {section,stage,...state,showScene,step};
}
