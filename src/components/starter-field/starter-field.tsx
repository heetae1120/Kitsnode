"use client";
import {useEffect,useRef} from 'react';
import './starter-field.css';
import './starter-daylight.css';

/**
 * The starter's background, used only where it has room and a reason.
 *
 *   step 1, sale conditions  · forming    a hatched disc whose lines are drawn to different lengths
 *   step 2, additional costs · separating the disc falls into four bands that shift and tilt apart
 *   step 3+, the results     · none       the structure withdraws; the real chart, schedule and
 *                                          figures are the graphics from here on
 *
 * It lives only in the open margin beside the form: it is clipped a fixed gap short of the
 * content column and is not drawn at all where that margin is too narrow (tablets, phones).
 * Nothing passes behind a field or a figure. It moves only while a step changes; while the
 * visitor types it is still. The SVG is built once; only attributes change.
 */
const LINES=34,BANDS=4,GAP=48,MIN_MARGIN=150;
type State={dx:number[];dy:number[];tilt:number[];plane:number[];draw:number;outline:number;outlineOpacity:number;axis:number};
const forming:State={dx:[0,0,0,0],dy:[0,0,0,0],tilt:[0,0,0,0],plane:[0,0,0,0],draw:0,outline:.62,outlineOpacity:.55,axis:.4};
const separating:State={dx:[.02,.07,.12,.17],dy:[-.08,.11,-.14,.05],tilt:[0,-9,7,-4],plane:[.42,.24,.36,.2],draw:1,outline:1,outlineOpacity:.28,axis:.75};
const stateFor=(step:number)=>step<=1?forming:separating;

/** Each line's own length while the structure is still forming (deterministic, not random per visit). */
const formingLength=(i:number)=>.28+.62*Math.abs(Math.sin(i*12.9898+4.1)*43758.5453%1);

/** CSS cubic-bezier, for the same curves as the hero and the player. */
function bezier(x1:number,y1:number,x2:number,y2:number){
  const cx=3*x1,bx=3*(x2-x1)-cx,ax=1-cx-bx,cy=3*y1,by=3*(y2-y1)-cy,ay=1-cy-by;
  const sx=(t:number)=>((ax*t+bx)*t+cx)*t,sy=(t:number)=>((ay*t+by)*t+cy)*t,dx=(t:number)=>(3*ax*t+2*bx)*t+cx;
  return (x:number)=>{if(x<=0)return 0;if(x>=1)return 1;let t=x;for(let n=0;n<8;n++){const e=sx(t)-x;if(Math.abs(e)<1e-5)break;const d=dx(t);if(Math.abs(d)<1e-6)break;t-=e/d;}
    if(t<0||t>1){let lo=0,hi=1;t=x;for(let n=0;n<30;n++){if(sx(t)<x)lo=t;else hi=t;t=(lo+hi)/2;}}return sy(t);};
}
// The player's scene curve for the structure; the hero's copy curve for the first drawing of the lines.
const ease=bezier(.25,.1,.25,1),settle=bezier(.2,.75,.12,1);
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const mixState=(a:State,b:State,t:number,band:(k:number)=>number):State=>({
  dx:a.dx.map((v,k)=>mix(v,b.dx[k],band(k))),dy:a.dy.map((v,k)=>mix(v,b.dy[k],band(k))),tilt:a.tilt.map((v,k)=>mix(v,b.tilt[k],band(k))),plane:a.plane.map((v,k)=>mix(v,b.plane[k],band(k))),
  draw:mix(a.draw,b.draw,t),outline:mix(a.outline,b.outline,t),outlineOpacity:mix(a.outlineOpacity,b.outlineOpacity,t),axis:mix(a.axis,b.axis,t),
});

export function StarterField({step}:{step:number}){
  const root=useRef<HTMLDivElement>(null);
  const svg=useRef<SVGSVGElement>(null);
  const shown=useRef<State>(forming);
  const intro=useRef(0);
  const draw=useRef<(s:State)=>void>(()=>{});
  const layout=useRef<()=>void>(()=>{});
  const run=useRef(0);
  const resting=step>=3;

  // Build once; lay out again on resize.
  useEffect(()=>{
    const el=svg.current;
    if(!el)return;
    const ns='http://www.w3.org/2000/svg';
    const make=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>,parent:Element=el)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));parent.appendChild(n);return n;};
    el.replaceChildren();
    const clipId='kn-sf-clip';
    const clip=make('clipPath',{id:clipId},make('defs',{}));
    const clipRect=make('rect',{x:0,y:0,width:0,height:0},clip);
    const scene=make('g',{'clip-path':`url(#${clipId})`});
    const planeLayer=make('g',{class:'kn-sf-planes'},scene);
    const lineLayer=make('g',{class:'kn-sf-lines'},scene);
    const outline=make('circle',{class:'kn-sf-outline',pathLength:1},scene);
    const axis=make('line',{class:'kn-sf-axis',pathLength:1},scene);
    const planes=Array.from({length:BANDS},(_,k)=>make('rect',{class:k===2?'kn-sf-plane is-indigo':'kn-sf-plane'},planeLayer));
    const lines=Array.from({length:LINES},(_,i)=>make('line',{class:i%6===0?'kn-sf-line is-strong':'kn-sf-line',pathLength:1},lineLayer));
    let W=0,H=0,cx=0,cy=0,r=0;
    layout.current=()=>{
      W=el.clientWidth||window.innerWidth;H=el.clientHeight||window.innerHeight;
      el.setAttribute('viewBox',`0 0 ${W} ${H}`);
      // The open margin is whatever the content column leaves on the right.
      const column=root.current?.parentElement?.querySelector('.mp-main .mp-workspace')??root.current?.parentElement?.querySelector('.mp-main');
      const edge=column?column.getBoundingClientRect().right:W;
      const open=W-edge-GAP;
      root.current?.toggleAttribute('data-room',W-edge>=MIN_MARGIN);
      root.current?.style.setProperty('--sf-edge',Math.round(edge+GAP)+'px');
      // The disc starts at the margin's inner edge and runs off the screen.
      r=Math.min(H*.42,460);cx=edge+GAP+r*.98;cy=H*.6;
      clipRect.setAttribute('x',String(edge+GAP));clipRect.setAttribute('width',String(Math.max(0,open)));clipRect.setAttribute('height',String(H));
      outline.setAttribute('cx',String(cx));outline.setAttribute('cy',String(cy));outline.setAttribute('r',String(r));
      axis.setAttribute('x1',String(edge+GAP));axis.setAttribute('y1',String(cy));axis.setAttribute('x2',String(W));axis.setAttribute('y2',String(cy));
    };
    draw.current=(s:State)=>{
      const span=2*r/LINES,bandWidth=2*r/BANDS;
      lines.forEach((line,i)=>{
        const x=cx-r+(i+.5)*span,h=Math.sqrt(Math.max(0,r*r-(x-cx)**2));
        const k=Math.min(BANDS-1,Math.floor(i/(LINES/BANDS)));
        const bx=cx-r+(k+.5)*bandWidth;
        const tx=s.dx[k]*r,ty=s.dy[k]*r;
        line.setAttribute('x1',x.toFixed(1));line.setAttribute('y1',(cy-h).toFixed(1));line.setAttribute('x2',x.toFixed(1));line.setAttribute('y2',(cy+h).toFixed(1));
        line.setAttribute('transform',`translate(${tx.toFixed(1)} ${ty.toFixed(1)}) rotate(${s.tilt[k].toFixed(2)} ${bx.toFixed(1)} ${cy.toFixed(1)})`);
        // Forming: each line has drawn only part of its length; later, all of it.
        const length=Math.min(1,mix(formingLength(i),1,s.draw))*Math.min(1,intro.current*1.25-i/LINES*.25);
        line.style.strokeDasharray=`${Math.max(0,length).toFixed(3)} 1`;
      });
      planes.forEach((plane,k)=>{
        const bx=cx-r+k*bandWidth+s.dx[k]*r,by=cy-r*.86+s.dy[k]*r;
        plane.setAttribute('x',bx.toFixed(1));plane.setAttribute('y',by.toFixed(1));plane.setAttribute('width',bandWidth.toFixed(1));plane.setAttribute('height',(r*1.72).toFixed(1));
        plane.setAttribute('transform',`rotate(${s.tilt[k].toFixed(2)} ${(bx+bandWidth/2).toFixed(1)} ${cy.toFixed(1)})`);
        plane.style.opacity=s.plane[k].toFixed(3);
      });
      outline.style.strokeDasharray=`${(s.outline*intro.current).toFixed(3)} 1`;outline.style.opacity=s.outlineOpacity.toFixed(3);
      axis.style.strokeDasharray=`${(s.axis*intro.current).toFixed(3)} 1`;
    };
    layout.current();
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The first drawing of the structure: lines extend from the top, unhurried.
    if(reduced){intro.current=1;draw.current(shown.current);}
    else{
      const start=performance.now();
      const grow=(now:number)=>{intro.current=settle(Math.min(1,(now-start)/1800));draw.current(shown.current);if(intro.current<1)run.current=requestAnimationFrame(grow);};
      run.current=requestAnimationFrame(grow);
    }
    const onResize=()=>{layout.current();draw.current(shown.current);};
    window.addEventListener('resize',onResize);
    return ()=>{window.removeEventListener('resize',onResize);cancelAnimationFrame(run.current);};
  },[]);

  // A step change moves the structure to its next state; bands follow one another by 70ms.
  // From the results on, it only withdraws (CSS fades the layer) and stays still.
  useEffect(()=>{
    // The column can change width between steps.
    const frame0=requestAnimationFrame(()=>{layout.current();draw.current(shown.current);});
    if(step>=3)return ()=>cancelAnimationFrame(frame0);
    const target=stateFor(step),from=shown.current;
    if(from===target)return ()=>cancelAnimationFrame(frame0);
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduced){shown.current=target;draw.current(target);return ()=>cancelAnimationFrame(frame0);}
    // An interrupted change continues from wherever the structure was left.
    const start=performance.now(),duration=1300,lag=70;
    let frame=0;
    const tick=(now:number)=>{
      const t=ease(Math.min(1,(now-start)/duration));
      const band=(k:number)=>ease(Math.min(1,Math.max(0,(now-start-k*lag)/duration)));
      const s=mixState(from,target,t,band);
      shown.current=s;draw.current(s);
      if(now-start<duration+BANDS*lag)frame=requestAnimationFrame(tick);else{shown.current=target;draw.current(target);}
    };
    frame=requestAnimationFrame(tick);
    return ()=>{cancelAnimationFrame(frame);cancelAnimationFrame(frame0);};
  },[step]);

  return <div ref={root} className="kn-sf" aria-hidden="true" data-resting={resting?'':undefined}><svg ref={svg} className="kn-sf-svg" focusable="false"/><i className="kn-sf-paper"/></div>;
}
