"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {createSphereRenderer,type SphereFrame} from './daylight-sphere';

import {heroMessages} from '@/data/agency-content';

/** Five keys on one clock: 00:00, 06:00, 12:00, 18:00 and 24:00. */
const lastScene=4;
type RGB=readonly [number,number,number];
type RGBA=readonly [number,number,number,number];
type Key={stars:number;bg:RGB;bg2:RGB;ink:RGB;sub:RGB;line:RGB;glow:RGBA;core:RGB;edge:RGB;earth:RGB;halo:RGBA;rim:RGBA;shade:number;shadeOpacity:number;
  /** The city: how many windows are lit (0–1), how much traffic moves, and its two building tones. */
  lit:number;traffic:number;near:RGB;far:RGB;
  /** How far the body has turned from moon (0) to sun (1). */
  sun:number};

/** One key per moment: midnight, morning, midday, blue hour, midnight again. */
const keys:readonly Key[]=[
  {stars:1,bg:[24,28,45],bg2:[49,58,86],ink:[245,241,232],sub:[184,190,212],line:[58,65,94],glow:[170,181,208,.14],core:[176,186,210],edge:[122,134,166],earth:[33,39,61],halo:[170,181,208,0],rim:[170,181,208,.22],shade:.3,shadeOpacity:1,lit:.32,traffic:.3,near:[13,15,26],far:[31,36,58],sun:0},
  {stars:.05,bg:[208,191,195],bg2:[196,183,192],ink:[37,37,53],sub:[70,64,80],line:[184,168,174],glow:[241,194,159,.5],core:[252,230,206],edge:[241,194,159],earth:[192,174,180],halo:[241,194,159,.5],rim:[241,194,159,.55],shade:1.75,shadeOpacity:.18,lit:.1,traffic:.6,near:[178,162,172],far:[192,176,184],sun:.75},
  {stars:0,bg:[245,241,232],bg2:[252,251,247],ink:[23,23,23],sub:[94,90,81],line:[216,211,200],glow:[243,196,111,.3],core:[252,236,200],edge:[243,196,111],earth:[243,196,111],halo:[243,196,111,.72],rim:[231,169,78,.5],shade:2.4,shadeOpacity:0,lit:0,traffic:.75,near:[225,219,207],far:[236,231,221],sun:1},
  {stars:.18,bg:[36,44,80],bg2:[92,76,98],ink:[245,241,232],sub:[200,202,222],line:[72,80,116],glow:[236,158,92,.26],core:[255,226,186],edge:[232,140,72],earth:[44,50,84],halo:[236,158,92,.28],rim:[236,158,92,.42],shade:.9,shadeOpacity:.6,lit:.66,traffic:1,near:[22,26,48],far:[48,54,88],sun:.9},
  {stars:1,bg:[17,19,32],bg2:[36,42,64],ink:[245,241,232],sub:[178,184,206],line:[52,58,84],glow:[170,181,208,.1],core:[176,186,210],edge:[122,134,166],earth:[24,28,46],halo:[170,181,208,0],rim:[170,181,208,.2],shade:.3,shadeOpacity:1,lit:.36,traffic:.4,near:[9,10,19],far:[25,28,46],sun:0},
];

/**
 * How the sphere is lit in each scene. lightZ is the light's depth: behind the sphere at
 * night (a thin lit edge), level with it at dusk, in front of it by midday (a full face).
 */
type SphereKey={lit:RGB;shadow:RGB;core:RGB;edge:RGB;halo:RGB;haloAmount:number;lightZ:number};
const sphereKeys:readonly SphereKey[]=[
  {lit:[178,188,212],shadow:[30,35,56],core:[250,236,205],edge:[236,178,96],halo:[150,165,205],haloAmount:.06,lightZ:-.5},
  {lit:[232,210,194],shadow:[184,166,174],core:[253,240,224],edge:[240,196,160],halo:[241,194,159],haloAmount:.3,lightZ:.55},
  {lit:[252,236,200],shadow:[240,210,160],core:[255,246,224],edge:[240,180,94],halo:[243,190,112],haloAmount:.36,lightZ:1},
  {lit:[246,196,140],shadow:[70,62,90],core:[255,226,186],edge:[236,140,70],halo:[236,150,90],haloAmount:.28,lightZ:.18},
  {lit:[170,180,206],shadow:[22,26,44],core:[246,232,204],edge:[230,170,96],halo:[150,165,205],haloAmount:.05,lightZ:-.55},
];

/** The staged clock reading for a time on the 0–4 clock: 0 is 00:00, 4 is 24:00. */
export function clockAt(time:number){
  const minutes=Math.round(Math.min(lastScene,Math.max(0,time))/lastScene*1440);
  return [String(Math.floor(minutes/60)).padStart(2,'0'),String(minutes%60).padStart(2,'0')] as const;
}

const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const smooth=(t:number,from=.3,to=.7)=>{const x=Math.min(1,Math.max(0,(t-from)/(to-from)));return x*x*(3-2*x);};
const rgb=(c:readonly number[])=>`rgb(${c.slice(0,3).map(Math.round).join(' ')})`;
const rgba=(c:readonly number[])=>`rgb(${c.slice(0,3).map(Math.round).join(' ')} / ${c[3].toFixed(3)})`;

/**
 * Where the body sits for a progress value between 0 and 1. It travels clockwise on an
 * ellipse around a point below the middle of the screen: from lower left, over the top,
 * to the right. Phones get a tighter path higher up, clear of the copy.
 */
function orbit(progress:number,width:number,height:number){
  const phone=width<760;
  const angle=(200-220*progress)*Math.PI/180;
  const cx=width*.5, cy=height*(phone?.27:.55), rx=width*(phone?.5:.46), ry=height*(phone?.2:.58);
  return {angle,x:cx+rx*Math.cos(angle),y:cy-ry*Math.sin(angle),size:phone?Math.min(width*1.25,height*.62):Math.min(width*.72,height)};
}

/** Paints the whole stage for a continuous time value between 0 (00:00) and 4 (24:00). */
function paint(root:HTMLElement,time:number,width:number,height:number):SphereFrame{
  time=Math.min(lastScene,Math.max(0,time));
  const i=Math.min(lastScene-1,Math.floor(time));
  const a=keys[i],b=keys[i+1];
  // Dark to light flips text contrast, so that change happens in a narrow band and the
  // text colour switches once, at the same point the scene changes.
  const flips=a.bg[0]>128!==b.bg[0]>128;
  const t=flips?smooth(time-i,.47,.53):smooth(time-i);
  const textT=flips?(time-i<.5?0:1):t;
  const lerp=(x:readonly number[],y:readonly number[],k=t)=>x.map((v,n)=>mix(v,y[n],k));
  const progress=time/lastScene;
  const {angle,x,y,size}=orbit(progress,width,height);
  const shade=mix(a.shade,b.shade,t)*400;
  const set=(name:string,value:string)=>root.style.setProperty(name,value);
  set('--kn-hero-stars',mix(a.stars,b.stars,t).toFixed(3));
  set('--kn-hero-bg',rgb(lerp(a.bg,b.bg)));
  set('--kn-hero-bg2',rgb(lerp(a.bg2,b.bg2)));
  set('--kn-hero-ink',rgb(lerp(a.ink,b.ink,textT)));
  set('--kn-hero-sub',rgb(lerp(a.sub,b.sub,textT)));
  set('--kn-hero-line',rgb(lerp(a.line,b.line)));
  set('--kn-hero-glow',rgba(lerp(a.glow,b.glow)));
  set('--kn-hero-core',rgb(lerp(a.core,b.core)));
  set('--kn-hero-edge',rgb(lerp(a.edge,b.edge)));
  set('--kn-hero-earth',rgb(lerp(a.earth,b.earth)));
  set('--kn-hero-halo',rgba(lerp(a.halo,b.halo)));
  set('--kn-hero-rim',rgba(lerp(a.rim,b.rim)));
  set('--kn-hero-shade-opacity',mix(a.shadeOpacity,b.shadeOpacity,t).toFixed(3));
  // The shadow sits on the outer side of the path, so the lit edge faces the page.
  set('--kn-hero-shade-x',(Math.cos(angle)*shade).toFixed(1)+'px');
  set('--kn-hero-shade-y',(-Math.sin(angle)*shade).toFixed(1)+'px');
  set('--kn-city-lit',mix(a.lit,b.lit,t).toFixed(3));
  set('--kn-city-traffic',mix(a.traffic,b.traffic,t).toFixed(3));
  set('--kn-city-near',rgb(lerp(a.near,b.near)));
  set('--kn-city-far',rgb(lerp(a.far,b.far)));
  set('--kn-hero-progress',progress.toFixed(4));
  set('--kn-hero-gx',x.toFixed(1)+'px');
  set('--kn-hero-gy',y.toFixed(1)+'px');
  set('--kn-hero-size',size.toFixed(1)+'px');
  // The same position and timing, for the lit sphere drawn in WebGL.
  const sa=sphereKeys[i],sb=sphereKeys[i+1];
  const lightZ=mix(sa.lightZ,sb.lightZ,t),side=Math.sqrt(Math.max(0,1-lightZ*lightZ));
  return {
    x,y,radius:size*.4,
    // Light reaches the sphere from the page side, opposite its outward direction.
    light:[-Math.cos(angle)*side,-Math.sin(angle)*side,lightZ],
    sun:mix(a.sun,b.sun,t),
    lit:lerp(sa.lit,sb.lit),shadow:lerp(sa.shadow,sb.shadow),core:lerp(sa.core,sb.core),edge:lerp(sa.edge,sb.edge),halo:lerp(sa.halo,sb.halo),
    haloAmount:mix(sa.haloAmount,sb.haloAmount,t),
    room:lerp(a.glow.slice(0,3),b.glow.slice(0,3)),roomAmount:mix(a.glow[3],b.glow[3],t),roomRadius:Math.max(width,height)*1.05,
  };
}

/** Scene count and timing. A scene change takes about 450ms end to end. */
const scenes=heroMessages.length,last=scenes-1;
const DURATION=440;
/** Wheel travel (px) that counts as an intended step, and the quiet gap that ends a gesture. */
const THRESHOLD=28,GESTURE_GAP=170;
const SWIPE=36;
// Fast out, firm settle: the room changes quickly and lands without drift.
const settle=(t:number)=>1-Math.pow(1-t,3);

/**
 * The hero moves one scene at a time. The section is tall (one screen per scene) and the
 * stage is pinned, so the page's scroll position still says which scene is showing, but
 * the picture never follows the scroll continuously: inside the hero a wheel gesture, a
 * swipe or an arrow key changes the scene index by exactly one, the scroll position jumps
 * to that scene, and the clock, light, city and copy change together in about 450ms.
 *
 * - One gesture, one scene: wheel deltas are summed until they pass a small threshold,
 *   then input is locked until the change has finished and the wheel has gone quiet, so a
 *   trackpad's momentum never carries over into a second scene.
 * - Upward input goes back one scene.
 * - On the last scene, downward input is left to the browser and the page scrolls on into
 *   the next section; above and below the hero nothing is intercepted.
 * - The scrollbar, find-in-page and links still move the page; the scene then settles on
 *   the nearest one.
 * - With reduced motion the scene changes at once.
 */
export function useAgencyMotion(){
  const hero=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const hours=useRef<HTMLSpanElement>(null);
  const minutes=useRef<HTMLSpanElement>(null);
  const [active,setActive]=useState({scene:0,direction:1});
  const goRef=useRef<(next:number)=>void>(()=>{});
  const sceneRef=useRef(0);
  sceneRef.current=active.scene;

  const step=useCallback((direction:number)=>goRef.current(sceneRef.current+direction),[]);
  const showScene=useCallback((next:number)=>goRef.current(next),[]);

  useEffect(()=>{
    const section=hero.current,canvas=stage.current;
    if(!section||!canvas)return;
    const root=canvas.closest<HTMLElement>('.kn-home')??canvas;
    const surface=canvas.querySelector<HTMLCanvasElement>('.kn-sphere');
    const sphere=surface?createSphereRenderer(surface):null;
    // Without WebGL the SVG body stays visible instead.
    if(sphere)root.dataset.sphere='';
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');

    let scene=0,time:number=heroMessages[0].at,frame=0,shownClock='';
    let locked=false,lockedAt=0,lastWheel=-Infinity,sum=0,unlockTimer=0;

    const top=()=>section.getBoundingClientRect().top+window.scrollY;
    const range=()=>Math.max(1,section.offsetHeight-window.innerHeight);
    const sceneTop=(index:number)=>top()+range()*index/last;
    /** True while the page sits within the hero's scenes (from its top to its last scene). */
    const inside=()=>{const y=window.scrollY;return y>=sceneTop(0)-2&&y<=sceneTop(last)+2;};

    function draw(at:number){
      const body=paint(root,at,canvas!.clientWidth||window.innerWidth,canvas!.clientHeight||window.innerHeight);
      sphere?.draw(body);
      const [h,m]=clockAt(at);
      if(h+m!==shownClock){shownClock=h+m;if(hours.current)hours.current.textContent=h;if(minutes.current)minutes.current.textContent=m;}
    }

    /** Moves the room from its current time to the scene's time. */
    function animateTo(target:number){
      cancelAnimationFrame(frame);
      const from=time;
      if(reduced.matches||from===target){time=target;draw(time);return;}
      const start=performance.now();
      const tick=(now:number)=>{
        // A frame's timestamp can precede the start by a fraction of a millisecond.
        const t=Math.min(1,Math.max(0,(now-start)/DURATION));
        time=from+(target-from)*settle(t);
        draw(time);
        if(t<1)frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
    }

    function setScene(next:number,{jump=true}={}){
      next=Math.min(last,Math.max(0,next));
      if(next===scene)return false;
      const direction=next>scene?1:-1;
      scene=next;
      setActive({scene,direction});
      animateTo(heroMessages[scene].at);
      // Keep the scroll position on the scene, so the scrollbar and the release at the end agree.
      if(jump)window.scrollTo({top:Math.ceil(sceneTop(scene)),behavior:'instant'});
      return true;
    }
    goRef.current=(next:number)=>{
      if(!inside()){window.scrollTo({top:Math.ceil(sceneTop(Math.min(last,Math.max(0,next)))),behavior:'instant'});}
      setScene(next);
    };

    function lock(){locked=true;lockedAt=performance.now();}
    function maybeUnlock(){
      window.clearTimeout(unlockTimer);
      const now=performance.now();
      const wait=Math.max(DURATION-(now-lockedAt),GESTURE_GAP-(now-lastWheel));
      if(wait<=0){locked=false;sum=0;return;}
      unlockTimer=window.setTimeout(maybeUnlock,wait+5);
    }

    function onWheel(event:WheelEvent){
      if(event.ctrlKey||event.defaultPrevented)return;
      if(Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      if(!inside()){return;}
      const down=event.deltaY>0;
      lastWheel=performance.now();
      if(locked){event.preventDefault();maybeUnlock();return;}
      // Arriving mid-scene (from below, or after a scrollbar drag): this gesture only
      // settles the page on the scene it shows.
      if(Math.abs(window.scrollY-sceneTop(scene))>2&&!(down&&scene===last&&window.scrollY>sceneTop(scene))){
        event.preventDefault();
        window.scrollTo({top:Math.ceil(sceneTop(scene)),behavior:'instant'});
        lock();maybeUnlock();return;
      }
      // At the ends, input that leaves the hero is the browser's.
      if(down&&scene===last)return;
      if(!down&&scene===0&&window.scrollY<=sceneTop(0)+2)return;
      event.preventDefault();
      // Line and page wheels report small numbers; count them as one notch each.
      const delta=event.deltaMode===0?event.deltaY:Math.sign(event.deltaY)*THRESHOLD;
      if(Math.sign(delta)!==Math.sign(sum))sum=0;
      sum+=delta;
      if(Math.abs(sum)<THRESHOLD)return;
      sum=0;
      setScene(scene+(down?1:-1));
      lock();maybeUnlock();
    }

    // Touch: one swipe, one scene. The page does not move under the finger inside the hero.
    let touchY:number|null=null,touchOwned=false;
    function onTouchStart(event:TouchEvent){
      touchY=event.touches.length===1?event.touches[0].clientY:null;touchOwned=false;
    }
    function onTouchMove(event:TouchEvent){
      if(touchY===null||!inside())return;
      const dy=touchY-event.touches[0].clientY;
      if(!touchOwned){
        if(Math.abs(dy)<6)return;
        const down=dy>0;
        // Leaving the hero is a normal scroll.
        if((down&&scene===last&&!locked)||(!down&&scene===0))return;
        touchOwned=true;
      }
      event.preventDefault();
    }
    function onTouchEnd(event:TouchEvent){
      if(touchY===null)return;
      const dy=touchY-(event.changedTouches[0]?.clientY??touchY);
      const owned=touchOwned;
      touchY=null;touchOwned=false;
      if(!owned||locked||Math.abs(dy)<SWIPE)return;
      setScene(scene+(dy>0?1:-1));
      lock();lastWheel=performance.now()-GESTURE_GAP;maybeUnlock();
    }

    // Keyboard: the keys that scroll the page step through the scenes while inside the hero.
    function onKey(event:KeyboardEvent){
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||!inside())return;
      const target=event.target as HTMLElement|null;
      if(target?.closest('input,textarea,select,[contenteditable=true]'))return;
      const down=['ArrowDown','PageDown'].includes(event.key)||(event.key===' '&&!event.shiftKey);
      const up=['ArrowUp','PageUp'].includes(event.key)||(event.key===' '&&event.shiftKey);
      if(!down&&!up)return;
      if((down&&scene===last)||(up&&scene===0))return;
      event.preventDefault();
      if(locked&&performance.now()-lockedAt<DURATION)return;
      setScene(scene+(down?1:-1));
    }

    // Anything else that moves the page (scrollbar, links, find, restored position) settles
    // the scenes on the nearest one, still as a cut rather than a scrub.
    function onScroll(){
      if(!inside())return;
      const nearest=Math.round((window.scrollY-sceneTop(0))/range()*last);
      if(nearest!==scene)setScene(nearest,{jump:false});
    }
    function onResize(){sphere?.resize();draw(time);}

    // Start on whichever scene the page opened at.
    scene=inside()?Math.min(last,Math.max(0,Math.round((window.scrollY-sceneTop(0))/range()*last))):window.scrollY>sceneTop(last)?last:0;
    time=heroMessages[scene].at;
    setActive({scene,direction:1});
    draw(time);

    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('touchstart',onTouchStart,{passive:true});
    window.addEventListener('touchmove',onTouchMove,{passive:false});
    window.addEventListener('touchend',onTouchEnd,{passive:true});
    window.addEventListener('keydown',onKey);
    window.addEventListener('scroll',onScroll,{passive:true});
    window.addEventListener('resize',onResize);
    return ()=>{
      cancelAnimationFrame(frame);window.clearTimeout(unlockTimer);
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('touchstart',onTouchStart);
      window.removeEventListener('touchmove',onTouchMove);
      window.removeEventListener('touchend',onTouchEnd);
      window.removeEventListener('keydown',onKey);
      window.removeEventListener('scroll',onScroll);
      window.removeEventListener('resize',onResize);
      sphere?.dispose();
      delete root.dataset.sphere;
    };
  },[]);

  return {hero,stage,hours,minutes,...active,showScene,step,lastScene:last};
}
