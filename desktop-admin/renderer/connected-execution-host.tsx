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
 return <section className="connected-performance-report" aria-label="10분 실행 호스트 상태"><h3>10분 실행 호스트 상태</h3><p role="status" aria-live="polite">{visible?labels[visible.state]:loading?'상태를 확인하고 있습니다.':'상태를 확인하지 못했습니다.'}</p><button type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>호스트 상태 다시 확인</button><p>동작 중 표시는 개별 입찰의 성공을 의미하지 않습니다. 각 상품의 실행 상태와 확인이 필요한 결과를 함께 확인해 주세요.</p>{visible?.enabled&&<p>로그아웃해도 서버의 승인된 실행 규칙은 유지됩니다. 상품의 자동입찰을 멈추려면 해당 상품의 중지를 사용해 주세요. 처리량 한도나 조회 실패로 개별 상품의 확인이 지연될 수 있습니다.</p>}</section>;
}
