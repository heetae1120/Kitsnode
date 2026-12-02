import {useEffect,useRef,useState} from 'react';
type Identity={actorId:string;sessionId:string};
type State={enabled:boolean;state:'disabled'|'idle'|'running'|'attention'|'stopped'};
type Host={status:()=>Promise<unknown>};
type Session={status:()=>Promise<unknown>};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function parse(value:unknown,identity:Identity):State|null{
 if(!object(value)||Object.keys(value).length!==4||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||!object(value.state)||Object.keys(value.state).length!==2)return null;
 const state=value.state;if(typeof state.enabled!=='boolean'||typeof state.state!=='string'||!(state.enabled===false?state.state==='disabled':['idle','running','attention','stopped'].includes(state.state)))return null;
 return {enabled:state.enabled,state:state.state as State['state']};
}
const labels={disabled:'비활성',idle:'시작 대기',running:'동작 중',attention:'확인 필요',stopped:'중지됨'};
export function ConnectedExecutionHost({identity,session,host}:{identity:Identity;session:Session;host:Host}){
 const key=identity.actorId+':'+identity.sessionId,[snapshot,setSnapshot]=useState<{key:string;state:State|null}|null>(null),[refresh,setRefresh]=useState(0),[loading,setLoading]=useState(false),sequence=useRef(0);
 const visible=snapshot?.key===key?snapshot.state:null;
 useEffect(()=>{
  let active=true,busy=false;const ticket=++sequence.current;setSnapshot(null);
  const current=()=>active&&sequence.current===ticket;
  const allowed=async()=>{const s=await session.status();return object(s)&&s.status==='authenticated'&&s.actorId===identity.actorId&&s.sessionId===identity.sessionId;};
  const read=async()=>{
   if(busy||!current())return;busy=true;setLoading(true);
   try{if(!await allowed()||!current())throw Error('unavailable');const value=await host.status();if(!current()||!await allowed()||!current())throw Error('unavailable');setSnapshot({key,state:parse(value,identity)});}
   catch{if(current())setSnapshot({key,state:null});}finally{busy=false;if(current())setLoading(false);}
  };
  void read();const timer=setInterval(()=>void read(),15000);return()=>{active=false;sequence.current++;clearInterval(timer);};
 },[key,identity.actorId,identity.sessionId,session,host,refresh]);
 return <section className="connected-performance-report" aria-label="자동입찰 실행 상태"><h3>자동입찰 실행 상태</h3><p role="status" aria-live="polite">{visible?labels[visible.state]:loading?'상태를 확인하고 있습니다.':'상태를 확인하지 못했습니다.'}</p><button type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>상태 새로고침</button>{visible?.enabled&&<p>로그아웃해도 자동입찰은 계속됩니다. 중지는 상품별 중지 버튼을 사용하세요.</p>}</section>;
}
