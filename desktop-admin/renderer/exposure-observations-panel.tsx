import {useEffect,useState} from 'react';
export type ExposureObservationsApi={read:(input:Record<string,unknown>)=>Promise<unknown>};
type RecordRow={episodeId:string;automationOnConfirmedAtMs:number;firstObservedAtMs:number|null;elapsedMs:number|null;groupOnConfirmedAtMs:number|null;elapsedFromGroupOnConfirmationMs:number|null;scheduledWindowStartsAtMs?:number;elapsedFromScheduledWindowMs?:number;keyword:string|null;rank:number|null;episodeState:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const time=(x:number)=>new Date(x).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
function duration(ms:number){const seconds=Math.floor(ms/1000),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);return hours?`${hours}시간 ${minutes}분 ${seconds%60}초`:minutes?`${minutes}분 ${seconds%60}초`:`${(ms/1000).toLocaleString('ko-KR',{maximumFractionDigits:1})}초`;}
export function ExposureObservationsPanel({api,identity,scope,expanded=false}:{expanded?:boolean;api?:ExposureObservationsApi;identity:{actorId:string;sessionId:string};scope:{connectionId:string;campaignId:string;groupId:string;productId:string}}){
 const context=[identity.actorId,identity.sessionId,...Object.values(scope)].join(':'),[snapshot,setSnapshot]=useState<{context:string;items:RecordRow[]}|null>(null),[failed,setFailed]=useState(false);
 useEffect(()=>{if(!api)return;let live=true,busy=false;setFailed(false);const read=async()=>{if(busy)return;busy=true;try{const x=await api.read(scope);if(!live)return;if(!object(x)||x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||Object.entries(scope).some(([k,v])=>x[k]!==v)||!Array.isArray(x.items))throw Error();setSnapshot({context,items:x.items as RecordRow[]});setFailed(false);}catch{if(live)setFailed(true);}finally{busy=false;}};void read();const timer=setInterval(()=>void read(),5000);return()=>{live=false;clearInterval(timer);};},[api,context]);
 if(!api)return null;const rows=snapshot?.context===context?snapshot.items:[];
 const Container=expanded?'section':'details';
 return <Container className="exposure-observations-panel">{!expanded&&<summary>첫 광고 노출 관측 기록</summary>}
  <p className="scope-note">프로그램이 자동입찰 ON을 확인한 뒤, 해당 대표 키워드에서 이 그룹의 광고 소재를 처음 관측하기까지의 시간입니다. 자동입찰 ON 확인 후 경과에는 예약 대기 시간이 포함됩니다. 실제 광고 활성화·최초 노출 시각을 확정한 기록이 아니며 수집 간격·조회 지연을 포함합니다.</p>
  {failed?<p role="status">관측 기록을 읽지 못했습니다.</p>:rows.length===0?<p>아직 기록된 실행이 없습니다.</p>:rows.map(r=>{
   const scheduled=r.firstObservedAtMs!==null&&Number.isSafeInteger(r.scheduledWindowStartsAtMs)&&Number(r.scheduledWindowStartsAtMs)>=0&&Number(r.scheduledWindowStartsAtMs)<=r.firstObservedAtMs&&Number.isSafeInteger(r.elapsedFromScheduledWindowMs)&&Number(r.elapsedFromScheduledWindowMs)>=0&&r.elapsedFromScheduledWindowMs===r.firstObservedAtMs-Number(r.scheduledWindowStartsAtMs);
   return <article key={r.episodeId}><p>자동입찰 ON 확인: {time(r.automationOnConfirmedAtMs)}</p>{r.firstObservedAtMs===null?<p>{r.episodeState==='active'?'첫 광고 노출 관측 대기':'이 실행에서 첫 광고 노출 관측을 확인하지 못했습니다.'}</p>:<>
    <p>첫 관측: {time(r.firstObservedAtMs)}</p><p>자동입찰 ON 확인 후 경과: {r.elapsedMs===null?'시간 확인 필요':duration(r.elapsedMs)}</p>
    {scheduled&&<p>설정 시간대 시작(예정): {time(Number(r.scheduledWindowStartsAtMs))} · 예정 시작 후 첫 관측까지: {duration(Number(r.elapsedFromScheduledWindowMs))}</p>}
    <p>대표 키워드 {r.keyword} · PC 쇼핑검색 광고 {r.rank}위</p>{r.elapsedFromGroupOnConfirmationMs!==null&&<p>그룹 광고 ON 확인 이후: {duration(r.elapsedFromGroupOnConfirmationMs)}</p>}
   </>}</article>;
  })}
 </Container>;
}
