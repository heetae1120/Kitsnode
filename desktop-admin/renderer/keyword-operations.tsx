import {useEffect,useRef,useState} from 'react';
import {KeywordCandidates,type KeywordPerformanceRead} from './keyword-candidates';
import {KeywordChips} from './keyword-overview';
import type {CrossExclusionApi} from './cross-exclusion-panel';
import type {ProfileScope} from './saved-advertising-profiles';

type Row={keyword:string;matchType:'EXACT'|'PHRASE'};
type Review={id:string;version:number;keyword:string;preserved:Row[]};
type Identity={actorId:string;sessionId:string};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const isRow=(x:unknown):x is Row=>object(x)&&typeof x.keyword==='string'&&['EXACT','PHRASE'].includes(String(x.matchType));
const rowKey=(row:Row)=>row.matchType+':'+row.keyword.normalize('NFC').toLocaleUpperCase('en-US');
const messages:Record<string,string>={
 direct_existing:'이미 네이버 제외 검색어에 등록돼 있습니다.',
 direct_conflict:'현재 대표 키워드입니다. 대표 키워드를 변경한 뒤 요청하세요.',
 cross_plan_pending:'기존 교차 제외 변경이 남아 있습니다. 그룹 설정에서 먼저 확인하세요.',
 group_not_stopped_or_unverified:'대상 그룹과 같은 상품의 운영 상태를 확인하세요. 그룹 광고와 자동입찰이 모두 중지된 상태에서 적용합니다.',
 group_running_or_unverified:'그룹 광고 또는 자동입찰 상태가 바뀌었습니다. 운영 중지 상태를 확인하세요.',
 intermediate_exclusion_limit:'기존 목록을 유지하면 네이버 제외 검색어 한도를 넘습니다.',
 writes_disabled:'이 계정에서 제외 검색어 변경이 비활성화돼 있습니다.',
 partial_or_unknown_result:'네이버 반영을 확인하지 못했습니다. 다시 저장하기 전에 현재 제외 목록을 조회하세요.',
 write_result_unknown:'네이버 반영을 확인하지 못했습니다. 다시 저장하기 전에 현재 제외 목록을 조회하세요.',
 snapshot_changed:'검토 이후 네이버 제외 목록이 바뀌었습니다. 다시 조회하고 검토하세요.'
};

export function KeywordOperations({scope,identity,read,cross,editable,disabled=false,inlineBoard=false}:{inlineBoard?:boolean;scope:ProfileScope;identity:Identity;read?:KeywordPerformanceRead;cross?:CrossExclusionApi;editable:boolean;disabled?:boolean}){
 const [keywords,setKeywords]=useState<Row[]|null>(null),[term,setTerm]=useState(''),[review,setReview]=useState<Review|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[verified,setVerified]=useState<string[]>([]);
 const pending=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{if(inlineBoard&&cross&&editable&&!disabled)void run(async()=>{await inspect();});},[inlineBoard,cross,editable,disabled]);
 const reference={groupId:scope.groupId,productId:scope.productId};
 async function request(action:string,fields:Record<string,unknown>){
  const result=await cross?.request({action,connectionId:scope.connectionId,campaignId:scope.campaignId,...fields});
  if(!live.current)throw Error('화면이 변경됐습니다.');
  if(!object(result)||result.status!=='ready'||result.actorId!==identity.actorId||result.sessionId!==identity.sessionId||
    result.connectionId!==scope.connectionId||result.campaignId!==scope.campaignId)
   throw Error(object(result)?messages[String(result.reason)]??'네이버 제외 검색어 상태를 확인하지 못했습니다. 다시 조회해 주세요.':'네이버 연결을 확인해 주세요.');
  return result;
 }
 async function inspect(){
  const result=await request('inspect',{operationId:crypto.randomUUID(),groups:[reference]});
  const inspected=(result.inspection as {groups?:{groupId:string;productId:string;rows:unknown}[]}|undefined)?.groups;
  const selected=inspected?.find(group=>group.groupId===scope.groupId&&group.productId===scope.productId);
  if(!selected||!Array.isArray(selected.rows)||!selected.rows.every(isRow))throw Error('현재 제외 목록을 확인하지 못했습니다.');
  setKeywords(selected.rows);
  return selected.rows as Row[];
 }
 async function run(operation:()=>Promise<void>){
  if(pending.current||!cross||disabled)return;
  pending.current=true;setBusy(true);setMessage('');
  try{await operation();}catch(error){if(live.current)setMessage(error instanceof Error?error.message:'상태 확인이 필요합니다.');}
  finally{pending.current=false;if(live.current)setBusy(false);}
 }
 function preview(value:string){
  const keyword=value.trim().normalize('NFC');
  if(!editable||!keyword||keyword.length>100)return;
  void run(async()=>{
   setReview(null);
   const result=await request('prepare_direct',{operationId:crypto.randomUUID(),groups:[reference],anchorGroupId:scope.groupId,keyword});
   const plan=result.plan as {id:string;version:number;status:string;groups:{groupId:string;add:Row[];remove:Row[];preserve:Row[]}[]}|undefined;
   const target=plan?.groups.find(group=>group.groupId===scope.groupId);
   if(!plan||plan.status!=='review_required'||!target||!target.preserve.every(isRow)||target.add.length!==1||!isRow(target.add[0])||
    target.add[0].keyword!==keyword||target.add[0].matchType!=='EXACT'||plan.groups.some(group=>group.remove.length||group.groupId!==scope.groupId&&group.add.length))
    throw Error('선택한 검색어만 추가되는지 확인하지 못했습니다.');
   setReview({id:plan.id,version:plan.version,keyword,preserved:target.preserve});
  });
 }
 function apply(){
  if(!review||!editable)return;
  const planned=review,plan={planId:planned.id,planVersion:planned.version};
  void run(async()=>{
   setReview(null);
   const confirmed=await request('confirm',{...plan,operationId:crypto.randomUUID()});
   if(!object(confirmed.plan)||confirmed.plan.status!=='confirmed')throw Error('변경 계획을 확정하지 못했습니다.');
   const result=await request('apply',{...plan,operationId:crypto.randomUUID()});
   if(result.applied!==true||result.planId!==plan.planId||result.planVersion!==plan.planVersion||result.writeCount!==1)
    throw Error('추가 결과를 확인하지 못했습니다. 다시 저장하기 전에 네이버 제외 목록을 조회하세요.');
   let observed:Row[];
   try{observed=await inspect();}catch{throw Error('저장 응답을 받았습니다. 새로고침으로 네이버 제외 목록을 확인해 주세요.');}
   const expected=new Set([...planned.preserved,{keyword:planned.keyword,matchType:'EXACT'} as const].map(rowKey));
   const seen=new Set(observed.map(rowKey));
   if(seen.size!==expected.size||[...expected].some(key=>!seen.has(key)))
    throw Error('예상한 목록과 네이버 조회 결과가 다릅니다. 다시 저장하기 전에 변경 내용을 확인하세요.');
   setVerified(values=>[...values,planned.keyword]);setTerm('');
   setMessage('네이버애즈에서 기존 제외 목록 유지와 새 검색어 추가를 확인했습니다.');
  });
 }
 return <section className={'keyword-operations'+(inlineBoard?' keyword-columns':'')} aria-label="상품 검색어 실적과 제외 요청">
  <KeywordCandidates topOnly scope={scope} identity={identity} read={read} disabled={disabled||busy} onExclude={editable&&cross?value=>{setTerm(value);preview(value);}:undefined}/>
  <div className="keyword-exclusion-controls">
   <section className="keyword-group-card"><div className="profile-heading"><h4>{inlineBoard?'제외 키워드':'네이버 현재 제외 검색어'}</h4><button type="button" disabled={busy||!cross||!editable||disabled} onClick={()=>void run(async()=>{await inspect();})}>다시 조회</button></div>
    {keywords?<KeywordChips rows={keywords}/>:<p className="scope-note">조회하면 선택한 상품의 광고그룹에 등록된 제외 검색어를 표시합니다.</p>}
   </section>
   <section className="keyword-group-card"><h4>{inlineBoard?'삭제 키워드':'삭제 요청 · 노출 제외'}</h4>
    <p className="scope-note">정확히 일치하는 검색어를 광고그룹의 모든 소재에 제외로 추가합니다. 적용 전 기존 목록을 확인합니다.</p>
    <form onSubmit={event=>{event.preventDefault();preview(term);}}>
     <label>제외할 검색어 <input value={term} maxLength={100} disabled={busy||!cross||!editable||disabled} onChange={event=>{setTerm(event.target.value);setReview(null);}}/></label>
     <button type="submit" disabled={busy||!cross||!editable||disabled||!term.trim()}>변경 검토</button>
    </form>
    {review&&<div className="keyword-exclusion-review" role="group" aria-label="네이버애즈 저장 전 확인"><p><strong>{review.keyword}</strong> 추가 · 기존 {review.preserved.length}개 유지</p>
      <details><summary>유지할 검색어 보기</summary><KeywordChips rows={review.preserved}/></details>
      <button type="button" disabled={busy||disabled} onClick={apply}>네이버애즈에 추가 확정</button> <button type="button" disabled={busy} onClick={()=>setReview(null)}>취소</button></div>}
    {verified.length>0&&<ul>{verified.map(keyword=><li key={keyword}>{keyword} · <strong>반영 완료</strong></li>)}</ul>}
    {!editable&&<p className="scope-note">적용된 그룹 설정을 먼저 불러와 주세요.</p>}
    <p role="status" aria-live="polite">{busy?'네이버애즈 상태를 확인하고 있습니다…':message}</p>
   </section>
  </div>
 </section>;
}
