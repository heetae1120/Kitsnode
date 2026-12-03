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

/** The moments where the room turns between dark and light; no copy is shown across them. */
const flips=keys.slice(0,-1).flatMap((key,i)=>key.bg[0]>128!==keys[i+1].bg[0]>128?[i+.5]:[]);

/** Which message belongs to a time on the 0–4 clock. */
export function messageAt(time:number){
  let index=0;
  heroMessages.forEach((message,i)=>{if(time>=message.from)index=i;});
  return index;
}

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

/**
 * Scroll-linked hero: the page scrolls natively through a tall section while the stage
 * stays pinned and follows one day. Scrolling is never intercepted; the clock, the city,
 * the light and the copy all read the same scroll position. The scene buttons scroll to
 * the next or previous moment for anyone who prefers not to scroll.
 */
export function useAgencyMotion(){
  const hero=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const hours=useRef<HTMLSpanElement>(null);
  const minutes=useRef<HTMLSpanElement>(null);
  const [active,setActive]=useState({message:0,scene:0,quiet:false,upcoming:false});

  const sceneTop=useCallback((scene:number)=>{
    const section=hero.current;
    if(!section)return 0;
    const top=section.getBoundingClientRect().top+window.scrollY;
    return top+(section.offsetHeight-window.innerHeight)*scene/lastScene;
  },[]);

  const showScene=useCallback((next:number)=>{
    const scene=Math.min(lastScene,Math.max(0,next));
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({top:Math.ceil(sceneTop(scene)),behavior:reduced?'instant':'smooth'});
  },[sceneTop]);

  const current=useRef(0);
  current.current=active.scene;
  const step=useCallback((direction:number)=>showScene(current.current+direction),[showScene]);

  useEffect(()=>{
    const section=hero.current,canvas=stage.current;
    if(!section||!canvas)return;
    const root=canvas.closest<HTMLElement>('.kn-home')??canvas;
    const surface=canvas.querySelector<HTMLCanvasElement>('.kn-sphere');
    const sphere=surface?createSphereRenderer(surface):null;
    // Without WebGL the SVG body stays visible instead.
    if(sphere)root.dataset.sphere='';
    let frame=0;
    let shownClock='';
    function update(){
      frame=0;
      if(!section||!canvas)return;
      const range=Math.max(1,section.offsetHeight-window.innerHeight);
      const progress=Math.min(1,Math.max(0,-section.getBoundingClientRect().top/range));
      const time=progress*lastScene;
      // Paint on the page root so the header follows the same time of day.
      const body=paint(root,time,canvas.clientWidth||window.innerWidth,canvas.clientHeight||window.innerHeight);
      sphere?.draw(body);
      // The clock is written straight into the page: it changes every frame, React need not.
      const [h,m]=clockAt(time);
      if(h+m!==shownClock){shownClock=h+m;if(hours.current)hours.current.textContent=h;if(minutes.current)minutes.current.textContent=m;}
      // While the room turns from dark to light no text colour reads on both, so the
      // outgoing copy leaves before the change and the next copy arrives after it.
      const flip=flips.find(at=>Math.abs(time-at)<.06);
      const quiet=flip!==undefined;
      const upcoming=quiet&&time>=flip;
      const message=messageAt(time);
      const scene=Math.round(time);
      setActive(previous=>message===previous.message&&scene===previous.scene&&quiet===previous.quiet&&upcoming===previous.upcoming?previous:{message,scene,quiet,upcoming});
    }
    const request=()=>{if(!frame)frame=requestAnimationFrame(update);};
    const resize=()=>{sphere?.resize();request();};
    update();
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',resize);
    return ()=>{
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll',request);
      window.removeEventListener('resize',resize);
      sphere?.dispose();
      delete root.dataset.sphere;
    };
  },[]);

  return {hero,stage,hours,minutes,...active,showScene,step,lastScene};
}
