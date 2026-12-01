"use client";
import {useEffect,useRef} from 'react';
import './starter-field.css';

/**
 * The starter diagnosis' background: one abstract structure that follows the analysis.
 * It never stands for real figures. A hatched disc on a fine coordinate grid:
 *
 *   step 1, sale conditions  · forming   lines drawn to different lengths, the outline unfinished
 *   step 2, additional costs · separating the disc falls into four bands that shift, tilt and overlap
 *   step 3+, the result      · resolved   the bands close into one disc, the axis and centre settle
 *
 * The SVG is built once; only attributes change, and only while a step changes. It sits
 * behind the page in its own layer and never touches the input form.
 */
const LINES=34,BANDS=4;
type State={dx:number[];dy:number[];tilt:number[];plane:number[];draw:number;outline:number;outlineOpacity:number;echo:number;axis:number;point:number;grid:number};
const forming:State={dx:[0,0,0,0],dy:[0,0,0,0],tilt:[0,0,0,0],plane:[0,0,0,0],draw:0,outline:.62,outlineOpacity:.55,echo:0,axis:.34,point:0,grid:.7};
const separating:State={dx:[-.34,-.1,.16,.4],dy:[-.08,.11,-.14,.05],tilt:[0,-11,8,-4],plane:[.42,.24,.36,.2],draw:1,outline:1,outlineOpacity:.28,echo:.5,axis:.7,point:0,grid:.85};
const resolved:State={dx:[0,0,0,0],dy:[0,0,0,0],tilt:[0,0,0,0],plane:[0,0,0,0],draw:1,outline:1,outlineOpacity:.62,echo:0,axis:1,point:1,grid:1};
const stateFor=(step:number)=>step<=1?forming:step===2?separating:resolved;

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
  draw:mix(a.draw,b.draw,t),outline:mix(a.outline,b.outline,t),outlineOpacity:mix(a.outlineOpacity,b.outlineOpacity,t),echo:mix(a.echo,b.echo,t),axis:mix(a.axis,b.axis,t),point:mix(a.point,b.point,t),grid:mix(a.grid,b.grid,t),
});

export function StarterField({step}:{step:number}){
  const svg=useRef<SVGSVGElement>(null);
  const shown=useRef<State>(forming);
  const intro=useRef(0);
  const draw=useRef<(s:State)=>void>(()=>{});
  const run=useRef(0);

  // Build once; lay out again on resize.
  useEffect(()=>{
    const el=svg.current;
    if(!el)return;
    const ns='http://www.w3.org/2000/svg';
    const make=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>,parent:Element=el)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));parent.appendChild(n);return n;};
    el.replaceChildren();
    const gridLayer=make('g',{class:'kn-sf-grid'});
    const planeLayer=make('g',{class:'kn-sf-planes'});
    const echo=make('circle',{class:'kn-sf-echo',pathLength:1});
    const lineLayer=make('g',{class:'kn-sf-lines'});
    const outline=make('circle',{class:'kn-sf-outline',pathLength:1});
    const axis=make('line',{class:'kn-sf-axis',pathLength:1});
    const ticks=make('g',{class:'kn-sf-ticks'});
    const point=make('circle',{class:'kn-sf-point',r:3.5});
    const planes=Array.from({length:BANDS},(_,k)=>make('rect',{class:k===2?'kn-sf-plane is-indigo':'kn-sf-plane'},planeLayer));
    const lines=Array.from({length:LINES},(_,i)=>make('line',{class:i%6===0?'kn-sf-line is-strong':'kn-sf-line',pathLength:1},lineLayer));
    let W=0,H=0,cx=0,cy=0,r=0;
    function layout(){
      W=el!.clientWidth||window.innerWidth;H=el!.clientHeight||window.innerHeight;
      el!.setAttribute('viewBox',`0 0 ${W} ${H}`);
      const phone=W<760;
      // Large and partly beyond the edge of the screen, on the side the form leaves open.
      cx=phone?W*.92:W*.9;cy=phone?H*.78:H*.58;r=phone?W*.66:Math.min(W,H)*.47;
      gridLayer.replaceChildren();
      const step=phone?48:80;
      for(let x=step;x<W;x+=step)make('line',{x1:x,y1:0,x2:x,y2:H},gridLayer);
      for(let y=step;y<H;y+=step)make('line',{x1:0,y1:y,x2:W,y2:y},gridLayer);
      ticks.replaceChildren();
      for(let x=cx-r-160;x<W+20;x+=16)make('line',{x1:x,y1:cy-((Math.round((x-cx)/16))%5===0?7:3.5),x2:x,y2:cy},ticks);
      outline.setAttribute('cx',String(cx));outline.setAttribute('cy',String(cy));outline.setAttribute('r',String(r));
      axis.setAttribute('x1',String(cx-r-160));axis.setAttribute('y1',String(cy));axis.setAttribute('x2',String(W+20));axis.setAttribute('y2',String(cy));
      point.setAttribute('cx',String(cx));point.setAttribute('cy',String(cy));
    }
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
      echo.setAttribute('cx',(cx-r*.42).toFixed(1));echo.setAttribute('cy',(cy+r*.18).toFixed(1));echo.setAttribute('r',(r*.78).toFixed(1));
      echo.style.opacity=s.echo.toFixed(3);echo.style.strokeDasharray=`${s.echo>0?1:0} 1`;
      axis.style.strokeDasharray=`${(s.axis*intro.current).toFixed(3)} 1`;
      (ticks as SVGGElement).style.opacity=(Math.max(0,s.axis-.5)*2).toFixed(3);
      point.style.opacity=s.point.toFixed(3);
      (gridLayer as SVGGElement).style.opacity=(s.grid*intro.current).toFixed(3);
    };
    layout();
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The first drawing of the structure: lines extend from the top, unhurried.
    if(reduced){intro.current=1;draw.current(shown.current);}
    else{
      const start=performance.now();
      const grow=(now:number)=>{intro.current=settle(Math.min(1,(now-start)/1800));draw.current(shown.current);if(intro.current<1)run.current=requestAnimationFrame(grow);};
      run.current=requestAnimationFrame(grow);
    }
    const onResize=()=>{layout();draw.current(shown.current);};
    window.addEventListener('resize',onResize);
    return ()=>{window.removeEventListener('resize',onResize);cancelAnimationFrame(run.current);};
  },[]);

  // A step change moves the structure to its next state; bands follow one another by 70ms.
  useEffect(()=>{
    const target=stateFor(step),from=shown.current;
    if(from===target)return;
    // An interrupted change continues from wherever the structure was left.
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduced){shown.current=target;draw.current(target);return;}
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
    return ()=>cancelAnimationFrame(frame);
  },[step]);

  return <div className="kn-sf" aria-hidden="true"><svg ref={svg} className="kn-sf-svg" focusable="false"/><i className="kn-sf-paper"/></div>;
}
