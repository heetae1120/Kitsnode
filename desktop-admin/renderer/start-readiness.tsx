import {useCallback,useEffect,useState} from 'react';
import {GroupAdvertisingPanel,type GroupAdvertisingApi} from './group-advertising-panel';
import type {GroupStartTarget} from './group-start-flow';
import type {ProfileScope} from './saved-advertising-profiles';
function GroupReadiness({target,api,identity,onReady,onChanged}:{target:GroupStartTarget;api:GroupAdvertisingApi;identity:{actorId:string;sessionId:string};onReady:(key:string,ready:boolean)=>void;onChanged:()=>void}){
 const key=JSON.stringify([target.scope,target.profile.id,target.profile.revision]);
 const report=useCallback((ready:boolean)=>onReady(key,ready),[key,onReady]);
 return <GroupAdvertisingPanel api={api} identity={identity} {...target.scope} groupName={target.groupName??target.profile.name} compact onReady={report} onChanged={onChanged}/>;
}
export function StartReadiness({api,identity,targets,onReady,onChanged}:{api?:GroupAdvertisingApi;identity:{actorId:string;sessionId:string};targets:GroupStartTarget[];onReady:(ready:boolean)=>void;onChanged:()=>void}){
 const [checks,setChecks]=useState<Record<string,boolean>>({});
 const report=useCallback((key:string,ready:boolean)=>setChecks(old=>old[key]===ready?old:{...old,[key]:ready}),[]);
 const ready=!!api&&targets.length>0&&targets.every(t=>checks[JSON.stringify([t.scope,t.profile.id,t.profile.revision])]===true);
 useEffect(()=>{onReady(ready);},[ready,onReady]);
 return <section className="start-readiness" aria-label="광고 시작 준비 확인"><h4>여기서 확인하고 바로 해결하세요</h4><p>소재는 ON이어야 합니다. 캠페인·그룹은 최종 확정 후 운영 시간에 맞춰 켭니다. 수동으로 스위치를 켜면 현재 캠페인 상태에 따라 광고가 집행될 수 있습니다.</p>{api?targets.map(t=><GroupReadiness key={JSON.stringify([t.scope,t.profile.id,t.profile.revision])} target={t} api={api} identity={identity} onReady={report} onChanged={onChanged}/>):<p role="alert">광고 상태 연결을 확인하지 못했습니다.</p>}<p role="status">{ready?'권한·입찰 처리 상태·소재 ON 확인. 예산·순위 수집 조건은 실행 직전에 다시 검증합니다.':'소재 OFF 또는 조회·권한·진행 중 입찰 상태를 확인해 주세요. 문제를 해결하면 최종 확정 버튼이 활성화됩니다.'}</p></section>;
}
