"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {createSphereRenderer,type SphereFrame} from './daylight-sphere';

const lastScene=3;
type RGB=readonly [number,number,number];
type RGBA=readonly [number,number,number,number];
type Key={stars:number;bg:RGB;bg2:RGB;ink:RGB;sub:RGB;line:RGB;glow:RGBA;core:RGB;edge:RGB;earth:RGB;halo:RGBA;rim:RGBA;shade:number;shadeOpacity:number};

/** One key per scene: night, deep dawn, first light, morning. */
const keys:readonly Key[]=[
  {stars:1,bg:[24,28,45],bg2:[49,58,86],ink:[245,241,232],sub:[184,190,212],line:[58,65,94],glow:[170,181,208,.14],core:[176,186,210],edge:[122,134,166],earth:[33,39,61],halo:[170,181,208,0],rim:[170,181,208,.22],shade:.3,shadeOpacity:1},
  {stars:.5,bg:[48,57,81],bg2:[56,66,93],ink:[244,241,234],sub:[202,207,225],line:[82,91,118],glow:[182,191,216,.18],core:[212,218,234],edge:[160,170,198],earth:[64,73,100],halo:[196,188,206,.06],rim:[182,191,216,.3],shade:.62,shadeOpacity:1},
  {stars:.05,bg:[208,191,195],bg2:[196,183,192],ink:[37,37,53],sub:[70,64,80],line:[184,168,174],glow:[241,194,159,.5],core:[252,230,206],edge:[241,194,159],earth:[192,174,180],halo:[241,194,159,.5],rim:[241,194,159,.55],shade:1.75,shadeOpacity:.18},
  {stars:0,bg:[245,241,232],bg2:[252,251,247],ink:[23,23,23],sub:[94,90,81],line:[216,211,200],glow:[243,196,111,.3],core:[252,236,200],edge:[243,196,111],earth:[243,196,111],halo:[243,196,111,.72],rim:[231,169,78,.5],shade:2.4,shadeOpacity:0},
];

/**
 * How the sphere is lit in each scene. lightZ is the light's depth: behind the sphere at
 * night (a thin lit edge), level with it at dawn, in front of it by morning (a full face).
 */
type SphereKey={lit:RGB;shadow:RGB;core:RGB;edge:RGB;halo:RGB;haloAmount:number;lightZ:number};
const sphereKeys:readonly SphereKey[]=[
  {lit:[178,188,212],shadow:[30,35,56],core:[250,236,205],edge:[236,178,96],halo:[150,165,205],haloAmount:.06,lightZ:-.5},
  {lit:[196,203,224],shadow:[54,62,88],core:[250,236,205],edge:[236,178,96],halo:[170,182,215],haloAmount:.08,lightZ:-.22},
  {lit:[232,210,194],shadow:[184,166,174],core:[253,240,224],edge:[240,196,160],halo:[241,194,159],haloAmount:.3,lightZ:.55},
  {lit:[252,236,200],shadow:[240,210,160],core:[255,246,224],edge:[240,180,94],halo:[243,190,112],haloAmount:.36,lightZ:1},
];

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

/** Paints the whole stage for a continuous time value between 0 (night) and 3 (morning). */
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
    sun:smooth(progress,.45,.95),
    lit:lerp(sa.lit,sb.lit),shadow:lerp(sa.shadow,sb.shadow),core:lerp(sa.core,sb.core),edge:lerp(sa.edge,sb.edge),halo:lerp(sa.halo,sb.halo),
    haloAmount:mix(sa.haloAmount,sb.haloAmount,t),
    room:lerp(a.glow.slice(0,3),b.glow.slice(0,3)),roomAmount:mix(a.glow[3],b.glow[3],t),roomRadius:Math.max(width,height)*1.05,
  };
}

/**
 * Scroll-linked hero: the page scrolls natively through a tall section while the
 * stage stays pinned. Wheel gestures advance one scene while touch and scrollbar
 * movement continue to drive the stage directly.
 */
export function useAgencyMotion(){
  const hero=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [active,setActive]=useState({scene:0,direction:1,quiet:false,upcoming:false});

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
    function update(){
      frame=0;
      if(!section||!canvas)return;
      const range=Math.max(1,section.offsetHeight-window.innerHeight);
      const progress=Math.min(1,Math.max(0,-section.getBoundingClientRect().top/range));
      const time=progress*lastScene;
      // Paint on the page root so the header follows the same time of day.
      const body=paint(root,time,canvas.clientWidth||window.innerWidth,canvas.clientHeight||window.innerHeight);
      sphere?.draw(body);
      const scene=Math.round(time);
      // While the room turns from dark to light no text colour reads on both, so the
      // outgoing copy leaves before the change and the next copy arrives after it.
      const i=Math.min(lastScene-1,Math.floor(time));
      const quiet=keys[i].bg[0]>128!==keys[i+1].bg[0]>128&&Math.abs(time-i-.5)<.06;
      const upcoming=quiet&&time<scene;
      setActive(previous=>scene===previous.scene&&quiet===previous.quiet&&upcoming===previous.upcoming?previous:{scene,quiet,upcoming,direction:scene===previous.scene?previous.direction:scene>previous.scene?1:-1});
    }
    let lastWheel = -Infinity;
    let ownsGesture = false;
    let wheelTarget: number | undefined;
    let requestedAt = -Infinity;
    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.defaultPrevented || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const now = performance.now();
      const continuing = now - lastWheel < 180;
      lastWheel = now;
      if (continuing) {
        if (ownsGesture) event.preventDefault();
        return;
      }
      ownsGesture = false;
      const y = window.scrollY;
      if (y < sceneTop(0) - 2 || y > Math.ceil(sceneTop(lastScene))) return;
      const scene = wheelTarget !== undefined && now - requestedAt < 700 && Math.abs(y - sceneTop(wheelTarget)) > 2
        ? wheelTarget : current.current;
      const next = scene + Math.sign(event.deltaY);
      if (next < 0 || next > lastScene) {
        if (Math.abs(y - sceneTop(scene)) <= 2) return;
        event.preventDefault();
        ownsGesture = true;
        showScene(scene);
        return;
      }
      event.preventDefault();
      ownsGesture = true;
      wheelTarget = next;
      requestedAt = now;
      showScene(next);
    }
    const request=()=>{if(!frame)frame=requestAnimationFrame(update);};
    const resize=()=>{sphere?.resize();request();};
    function syncHash(){
      if(window.location.hash!=='#diagnosis')return;
      requestAnimationFrame(()=>window.scrollTo({top:Math.ceil(sceneTop(lastScene)),behavior:'instant'}));
    }
    update();
    syncHash();
    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('scroll',request,{passive:true});
    window.addEventListener('resize',resize);
    window.addEventListener('hashchange',syncHash);
    return ()=>{
      cancelAnimationFrame(frame);
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('scroll',request);
      window.removeEventListener('resize',resize);
      sphere?.dispose();
      delete root.dataset.sphere;
      window.removeEventListener('hashchange',syncHash);
    };
  },[sceneTop,showScene]);

  return {hero,stage,...active,showScene,step,lastScene};
}
