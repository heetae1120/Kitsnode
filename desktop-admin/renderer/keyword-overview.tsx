import {useEffect,useRef,useState} from 'react';
import {type StartPlan} from './operation-start-flow';
import type {AdvertisingProfile,AdvertisingProfilesApi,ProfileScope} from './saved-advertising-profiles';
import type {CrossExclusionApi} from './cross-exclusion-panel';
type Keyword={keyword:string;matchType?:string};
export function KeywordChips({rows,empty='없음'}:{rows:Keyword[];empty?:string}){
 return rows.length?<ul className="keyword-chips">{rows.map((row,i)=><li key={`${row.keyword}:${row.matchType}:${i}`}><span>{row.keyword}</span>{row.matchType&&<small>{row.matchType==='EXACT'?'정확히 일치':'구문 일치'}</small>}</li>)}</ul>:<p className="keyword-empty">{empty}</p>;
}
export function KeywordPlanCards({groups}:{groups:StartPlan['groups']}){
 return <div className="keyword-group-grid">{groups.map(g=><article className="keyword-group-card" key={g.groupId}><h5>{g.profileName}</h5>
  <div className="keyword-main"><span>메인 키워드</span><strong>{g.representativeKeyword}</strong></div>
  <div className="keyword-excluded"><h6>현재 제외 키워드 · {g.remove.length+g.preserve.length}개</h6><KeywordChips rows={[...g.remove,...g.preserve]}/></div>
  <details className="keyword-changes" open={g.add.length+g.remove.length>0}><summary>운영 시작 시 변경 · 추가 {g.add.length} / 삭제 {g.remove.length}</summary>
   <div data-keyword-change="add"><h6>＋ 추가 예정</h6><KeywordChips rows={g.add}/></div><div data-keyword-change="remove"><h6>− 프로그램 등록 항목 삭제 예정</h6><KeywordChips rows={g.remove}/></div>
  </details><p className="scope-note">현재 등록 항목과 변경 예정 항목을 구분한 조회 결과입니다.</p></article>)}</div>;
}
export function KeywordOverview({profile,identity,scope,api,profiles,currentKeyword}:{profile:AdvertisingProfile;identity:{actorId:string;sessionId:string};scope:ProfileScope;api?:CrossExclusionApi;profiles?:AdvertisingProfilesApi;currentKeyword?:string|null}){
 const [inspection,setInspection]=useState<{rows:Keyword[]}|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[observed,setObserved]=useState<number|null>(null);const epoch=useRef(0);
 useEffect(()=>{epoch.current++;setInspection(null);setObserved(null);setMessage('');setBusy(false);return()=>{epoch.current++;};},[identity.actorId,identity.sessionId,scope.connectionId,scope.campaignId,scope.groupId,scope.productId,profile.id,profile.revision]);
 const keywordChanged=currentKeyword!==undefined&&(currentKeyword??'')!==(profile.representativeKeyword??'');
 async function load(){if(!api||!profiles||busy)return;const ticket=++epoch.current;setBusy(true);setInspection(null);setMessage('');try{const value=await api.request({action:'inspect',connectionId:scope.connectionId,campaignId:scope.campaignId,operationId:crypto.randomUUID(),groups:[{groupId:scope.groupId,productId:scope.productId}]});if(epoch.current!==ticket)return;
 const x=value as {status?:string;actorId?:string;sessionId?:string;connectionId?:string;campaignId?:string;inspection?:{observedAtMs:number;groups:{groupId:string;productId:string;profileId:string;profileRevision:number;rows:Keyword[]}[]}};
 const group=x.inspection?.groups?.find(g=>g.groupId===scope.groupId&&g.productId===scope.productId&&g.profileId===profile.id&&g.profileRevision===profile.revision);
 if(x.status!=='ready'||x.actorId!==identity.actorId||x.sessionId!==identity.sessionId||x.connectionId!==scope.connectionId||x.campaignId!==scope.campaignId||!group||!Array.isArray(group.rows)||group.rows.some(r=>typeof r.keyword!=='string'||!['EXACT','PHRASE'].includes(r.matchType??'')))throw Error('현재 제외 키워드를 확인하지 못했습니다. 다시 조회해 주세요.');
 setInspection({rows:group.rows});setObserved(x.inspection!.observedAtMs);}catch(error){if(epoch.current===ticket)setMessage(error instanceof Error?error.message:'제외 키워드를 확인하지 못했습니다.');}finally{if(epoch.current===ticket)setBusy(false);}}
 return <section className="keyword-overview" aria-label="메인·제외 키워드 현황"><div className="profile-heading"><h4>메인·제외 키워드</h4><button type="button" disabled={!api||!profiles||!profile.selected||busy} onClick={()=>void load()}>{busy?'조회 중…':'제외 키워드 조회·새로고침'}</button></div>
  <div className="keyword-main">{keywordChanged&&<><span>변경할 메인 키워드 · 저장 전</span><strong>{currentKeyword||'미설정'}</strong><small>최종 검토에서 ‘설정만 저장’ 또는 ‘지금 시작·예약 등록’을 눌러 반영하세요.</small></>}<span>{keywordChanged?'현재 저장된 메인 키워드':'저장된 메인 키워드'}</span><strong>{profile.representativeKeyword||'미설정'}</strong><small>{profile.selected?'적용된 저장 설정':'적용 전 설정'} · PC 쇼핑검색</small></div>
  {inspection?<><p className="scope-note">조회 시각: {new Date(observed!).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} · 네이버 현재 등록 상태</p><div className="keyword-excluded"><h5>현재 제외 키워드 · {inspection.rows.length}개</h5><KeywordChips rows={inspection.rows}/></div></>:<p className="scope-note">제외 키워드는 조회 후 표시됩니다. 운영 중에도 조회할 수 있으며 광고 설정은 변경하지 않습니다.</p>}
  {!profile.selected&&<p>적용된 저장 설정에서 현재 제외 키워드를 조회할 수 있습니다.</p>}<p role="status" aria-live="polite">{message}</p>
 </section>;
}
