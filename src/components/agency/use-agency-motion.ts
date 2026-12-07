"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {heroMessages} from '@/data/agency-content';

const lastScene=heroMessages.length-1;
const wheelThreshold=28;
const wheelQuietMs=170;
const wheelHoldMs=460;
const swipeThreshold=36;
const touchReturnMargin=32;
const handoffMs=560;
const tolerance=2;

const clampScene=(index:number)=>Math.min(lastScene,Math.max(0,index));
const clampProgress=(value:number)=>Math.max(0,Math.min(1,value));

export function useAgencyMotion(){
  const hero=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [scene,setScene]=useState(0);
  const goRef=useRef<(next:number)=>void>(()=>{});
  const showScene=useCallback((next:number)=>goRef.current(next),[]);

  useEffect(()=>{
    if(!hero.current||!stage.current)return;
    const section=hero.current,canvas=stage.current;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');

    let active=0;
    let start=0,lastTop=0,exit=0,handoffProgress=-1;
    let glideFrame=0,touchReturnTimer=0;
    let lastWheel=-Infinity,wheelHoldUntil=0,wheelTravel=0,wheelConsumed=false;

    const sceneTop=(index:number)=>Math.round(start+(lastTop-start)*index/lastScene);
    const scrollTo=(top:number)=>window.scrollTo({top,behavior:'instant'});
    const canStep=(direction:number,y:number,returnMargin=tolerance)=>y>=start-tolerance
      && (y<exit-tolerance||(direction<0&&y<=exit+returnMargin))
      && (direction>0||y>start+tolerance||active>0);

    function activate(next:number){
      if(next===active)return;
      active=next;
      setScene(next);
    }

    function onScroll(){
      if(touchReturnTimer)scheduleTouchReturn();
      const y=window.scrollY;
      const progress=clampProgress((y-lastTop)/Math.max(1,exit-lastTop));
      if(progress!==handoffProgress){
        canvas.style.setProperty('--kn-handoff',String(progress));
        handoffProgress=progress;
      }
      activate(clampScene(Math.round((y-start)/Math.max(1,lastTop-start)*lastScene)));
    }

    function measure(){
      const height=section.offsetHeight;
      start=Math.round(section.getBoundingClientRect().top+window.scrollY);
      exit=start+height;
      lastTop=exit-canvas.offsetHeight;
      onScroll();
    }

    // A native fling may stop between the intro and the pinned last scene.
    function scheduleTouchReturn(){
      cancelTouchReturn();
      touchReturnTimer=window.setTimeout(()=>{
        touchReturnTimer=0;
        const y=window.scrollY;
        if(!glideFrame&&y>lastTop+tolerance&&y<exit-tolerance)glideTo(lastTop);
      },140);
    }

    function cancelTouchReturn(){
      window.clearTimeout(touchReturnTimer);
      touchReturnTimer=0;
    }

    function show(next:number){
      cancelTouchReturn();
      cancelAnimationFrame(glideFrame);
      glideFrame=0;
      activate(clampScene(next));
      scrollTo(sceneTop(active));
      onScroll();
    }
    goRef.current=show;

    function glideTo(top:number,done?:()=>void){
      const from=window.scrollY;
      if(reduced.matches||Math.abs(top-from)<=tolerance){
        scrollTo(top);
        onScroll();
        done?.();
        return;
      }
      const started=performance.now();
      const tick=(now:number)=>{
        const progress=clampProgress((now-started)/handoffMs);
        const eased=progress*progress*(3-2*progress);
        scrollTo(Math.round(from+(top-from)*eased));
        onScroll();
        glideFrame=progress<1?requestAnimationFrame(tick):0;
        if(!glideFrame)done?.();
      };
      glideFrame=requestAnimationFrame(tick);
    }

    function step(direction:number,keyboardTarget?:HTMLElement|null){
      cancelTouchReturn();
      const y=window.scrollY;
      if(y>lastTop+tolerance||(direction>0&&active===lastScene)){
        const servicesTitle=section.nextElementSibling?.querySelector<HTMLElement>('h2');
        const done=direction>0&&canvas.contains(keyboardTarget??null)
          ?()=>servicesTitle?.focus({preventScroll:true})
          :direction<0&&keyboardTarget===servicesTitle
            ?()=>canvas.querySelector<HTMLElement>('[aria-current=step]')?.focus({preventScroll:true})
            :undefined;
        glideTo(direction>0?exit:lastTop,done);
        return;
      }
      show(active+direction);
    }

    function onWheel(event:WheelEvent){
      if(event.ctrlKey||event.defaultPrevented||Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      const direction=Math.sign(event.deltaY);
      const now=performance.now();
      // A slow frame can stretch one stream of deltas past the quiet threshold.
      if(now>=wheelHoldUntil&&now-lastWheel>=wheelQuietMs){
        wheelTravel=0;
        wheelConsumed=false;
      }
      lastWheel=now;
      if(!glideFrame&&!canStep(direction,window.scrollY)){
        // Discard the tail of the gesture that just crossed into Services.
        if(wheelConsumed&&Math.abs(window.scrollY-exit)<=tolerance)event.preventDefault();
        return;
      }
      event.preventDefault();
      if(glideFrame){
        wheelConsumed=true;
        return;
      }
      if(wheelConsumed)return;
      const delta=event.deltaMode===0?event.deltaY:direction*wheelThreshold;
      if(Math.sign(wheelTravel)!==direction)wheelTravel=0;
      wheelTravel+=delta;
      if(Math.abs(wheelTravel)<wheelThreshold)return;
      wheelConsumed=true;
      wheelHoldUntil=now+wheelHoldMs;
      step(direction);
    }

    let touchStart:Touch|null=null,touchScrollStart=0;
    let touchMode:'pending'|'controlled'|'native'='pending';
    function clearTouch(){
      touchStart=null;
      touchMode='pending';
    }
    function onTouchStart(event:TouchEvent){
      cancelTouchReturn();
      clearTouch();
      if(event.touches.length===1){
        touchStart=event.touches[0];
        touchScrollStart=window.scrollY;
      }
    }
    function onTouchMove(event:TouchEvent){
      if(!touchStart||event.touches.length!==1){
        clearTouch();
        return;
      }
      if(touchMode==='native')return;
      const touch=event.touches[0];
      if(touchMode==='pending'){
        const dy=touchStart.clientY-touch.clientY;
        const dx=touchStart.clientX-touch.clientX;
        if(Math.max(Math.abs(dx),Math.abs(dy))<6)return;
        if(Math.abs(dy)<=Math.abs(dx)){
          clearTouch();
          return;
        }
        if(!event.cancelable||(!glideFrame&&!canStep(Math.sign(dy),touchScrollStart,touchReturnMargin))){
          touchMode='native';
          return;
        }
        touchMode='controlled';
      }
      if(event.cancelable)event.preventDefault();
    }
    function onTouchEnd(event:TouchEvent){
      const dy=touchStart?touchStart.clientY-(event.changedTouches[0]?.clientY??touchStart.clientY):0;
      if(touchMode==='controlled'&&!glideFrame&&Math.abs(dy)>=swipeThreshold)step(Math.sign(dy));
      if(touchMode==='native'&&dy<=-swipeThreshold&&touchScrollStart>=lastTop)scheduleTouchReturn();
      clearTouch();
    }

    function onKey(event:KeyboardEvent){
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey)return;
      const target=event.target instanceof HTMLElement?event.target:null;
      if(target?.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])'))return;
      if(event.key===' '&&target?.closest('button,a,summary,[role=button]'))return;
      const down=event.key==='ArrowDown'||event.key==='PageDown'||(event.key===' '&&!event.shiftKey);
      const up=event.key==='ArrowUp'||event.key==='PageUp'||(event.key===' '&&event.shiftKey);
      if(!down&&!up)return;
      const direction=down?1:-1;
      if(!glideFrame&&!canStep(direction,window.scrollY))return;
      event.preventDefault();
      if(!event.repeat&&!glideFrame)step(direction,target);
    }

    measure();
    const resize=new ResizeObserver(measure);
    resize.observe(section);
    resize.observe(canvas);
    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('touchstart',onTouchStart,{passive:true});
    window.addEventListener('touchmove',onTouchMove,{passive:false});
    window.addEventListener('touchend',onTouchEnd,{passive:true});
    window.addEventListener('touchcancel',clearTouch);
    window.addEventListener('keydown',onKey);
    window.addEventListener('scroll',onScroll,{passive:true});
    return ()=>{
      resize.disconnect();
      cancelTouchReturn();
      cancelAnimationFrame(glideFrame);
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('touchstart',onTouchStart);
      window.removeEventListener('touchmove',onTouchMove);
      window.removeEventListener('touchend',onTouchEnd);
      window.removeEventListener('touchcancel',clearTouch);
      window.removeEventListener('keydown',onKey);
      window.removeEventListener('scroll',onScroll);
    };
  },[]);

  return {hero,stage,scene,showScene};
}
