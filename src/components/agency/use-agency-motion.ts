"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {heroMessages} from '@/data/agency-content';

/**
 * Scene count and timing. The copy changes in about 550ms (agency.css); the light follows
 * over about 900ms. Input stays locked for the copy's change, so one gesture is one scene.
 */
const scenes=heroMessages.length,last=scenes-1;
const DURATION=520;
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
 * to that scene, and the time, light and copy all take that scene's state at once (CSS
 * animates them from data-scene / data-pos).
 *
 * - One gesture, one scene: wheel deltas are summed until they pass a small threshold,
 *   then input is locked until the change has finished and the wheel has gone quiet, so a
 *   trackpad's momentum never carries over into a second scene.
 * - Upward input goes back one scene.
 * - On the last scene, the next downward gesture carries the page to the top of the next
 *   section in one movement, and the first upward gesture there brings it back to the last
 *   scene. Further down the page, and on touch screens past the last scene, scrolling is
 *   the browser's own.
 * - The scrollbar, find-in-page and links still move the page; the scene then settles on
 *   the nearest one.
 * - With reduced motion the scene changes at once.
 */
export function useAgencyMotion(){
  const hero=useRef<HTMLElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const [active,setActive]=useState({scene:0,direction:1});
  const goRef=useRef<(next:number)=>void>(()=>{});
  const sceneRef=useRef(0);
  sceneRef.current=active.scene;

  const step=useCallback((direction:number)=>goRef.current(sceneRef.current+direction),[]);
  const showScene=useCallback((next:number)=>goRef.current(next),[]);

  useEffect(()=>{
    const section=hero.current,canvas=stage.current;
    if(!section||!canvas)return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');

    let scene=0;
    let locked=false,lockedAt=0,lastWheel=-Infinity,sum=0,unlockTimer=0;

    const top=()=>section.getBoundingClientRect().top+window.scrollY;
    const range=()=>Math.max(1,section.offsetHeight-window.innerHeight);
    const sceneTop=(index:number)=>top()+range()*index/last;
    /** True while the page sits within the hero's scenes (from its top to its last scene). */
    const inside=()=>{const y=window.scrollY;return y>=sceneTop(0)-2&&y<=sceneTop(last)+2;};

    function setScene(next:number,{jump=true}={}){
      next=Math.min(last,Math.max(0,next));
      if(next===scene)return false;
      const direction=next>scene?1:-1;
      scene=next;
      setActive({scene,direction});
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

    // The hand-off between the last scene and the next section: one gesture carries the
    // page the whole way, in about the time a scene change takes.
    let glide=0;
    const exitTop=()=>top()+section.offsetHeight;
    function glideTo(target:number){
      cancelAnimationFrame(glide);
      const from=window.scrollY,start=performance.now(),length=reduced.matches?0:620;
      const tick=(now:number)=>{
        const t=length?Math.min(1,Math.max(0,(now-start)/length)):1;
        window.scrollTo({top:Math.round(from+(target-from)*settle(t)),behavior:'instant'});
        if(t<1)glide=requestAnimationFrame(tick);
      };
      glide=requestAnimationFrame(tick);
      locked=true;lockedAt=performance.now()+(length-DURATION);
    }
    /** Between the last scene and the top of the next section. */
    const inHandOff=()=>{const y=window.scrollY;return y>sceneTop(last)+2&&y<exitTop()-2;};

    function onWheel(event:WheelEvent){
      if(event.ctrlKey||event.defaultPrevented)return;
      if(Math.abs(event.deltaY)<=Math.abs(event.deltaX))return;
      const down=event.deltaY>0;
      // At the top of the next section, the first upward gesture returns to the last scene.
      const atExit=Math.abs(window.scrollY-exitTop())<=2;
      if(!inside()&&!inHandOff()&&!(atExit&&!down&&!locked)){
        if(locked&&atExit){event.preventDefault();lastWheel=performance.now();maybeUnlock();}
        return;
      }
      lastWheel=performance.now();
      if(locked){event.preventDefault();maybeUnlock();return;}
      if(atExit||inHandOff()){
        event.preventDefault();
        glideTo(down?exitTop():Math.ceil(sceneTop(last)));
        maybeUnlock();return;
      }
      // Arriving mid-scene (from below, or after a scrollbar drag): this gesture only
      // settles the page on the scene it shows.
      if(Math.abs(window.scrollY-sceneTop(scene))>2&&!(down&&scene===last&&window.scrollY>sceneTop(scene))){
        event.preventDefault();
        window.scrollTo({top:Math.ceil(sceneTop(scene)),behavior:'instant'});
        lock();maybeUnlock();return;
      }
      // On the last scene, a downward gesture carries on into the next section.
      if(down&&scene===last){event.preventDefault();glideTo(exitTop());maybeUnlock();return;}
      // Above the first scene, input is the browser's.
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

    // Start on whichever scene the page opened at.
    scene=inside()?Math.min(last,Math.max(0,Math.round((window.scrollY-sceneTop(0))/range()*last))):window.scrollY>sceneTop(last)?last:0;
    setActive({scene,direction:1});

    window.addEventListener('wheel',onWheel,{passive:false});
    window.addEventListener('touchstart',onTouchStart,{passive:true});
    window.addEventListener('touchmove',onTouchMove,{passive:false});
    window.addEventListener('touchend',onTouchEnd,{passive:true});
    window.addEventListener('keydown',onKey);
    window.addEventListener('scroll',onScroll,{passive:true});
    return ()=>{
      cancelAnimationFrame(glide);window.clearTimeout(unlockTimer);
      window.removeEventListener('wheel',onWheel);
      window.removeEventListener('touchstart',onTouchStart);
      window.removeEventListener('touchmove',onTouchMove);
      window.removeEventListener('touchend',onTouchEnd);
      window.removeEventListener('keydown',onKey);
      window.removeEventListener('scroll',onScroll);
    };
  },[]);

  return {hero,stage,...active,showScene,step,lastScene:last};
}
