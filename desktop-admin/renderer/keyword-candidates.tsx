import {useEffect,useRef,useState} from 'react';
import type {ProfileScope} from './saved-advertising-profiles';
export type KeywordPerformanceRow={keyword:string;impressions:number;clicks:number;cost:number;directConversionRate:number|null};
export type KeywordPerformanceRead=(scope:ProfileScope)=>Promise<unknown>;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const validRow=(x:unknown):x is KeywordPerformanceRow=>object(x)&&typeof x.keyword==='string'&&!!x.keyword.trim()&&['impressions','clicks','cost'].every(k=>Number.isSafeInteger(x[k])&&Number(x[k])>=0)&&(x.directConversionRate===null||typeof x.directConversionRate==='number'&&Number.isFinite(x.directConversionRate)&&x.directConversionRate>=0);
const choiceMessage='대표 키워드를 변경했습니다. 설정을 저장하면 적용됩니다.';
const failure:Record<string,string>={access_denied:'광고계정 연결을 확인하고 다시 불러와 주세요.',rate_limited:'조회 요청이 많습니다. 잠시 후 다시 눌러 주세요.',timeout:'조회가 지연됐습니다. 다시 불러와 주세요.'};
export function KeywordCandidates({scope,identity,read,onChoose,disabled=false,readDisabled=false,currentKeyword,savedKeyword,topOnly=false,onExclude}:{scope:ProfileScope;identity:{actorId:string;sessionId:string};read?:KeywordPerformanceRead;onChoose?:(keyword:string)=>void;topOnly?:boolean;onExclude?:(keyword:string)=>void;disabled?:boolean;readDisabled?:boolean;currentKeyword?:string|null;savedKeyword?:string|null}){
 const [rows,setRows]=useState<KeywordPerformanceRow[]|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[observed,setObserved]=useState<number|null>(null),[truncated,setTruncated]=useState(false),[visible,setVisible]=useState(10);
 const version=useRef(0),context=[identity.actorId,identity.sessionId,...Object.values(scope)].join(':'),latest=useRef(context);latest.current=context;
 useEffect(()=>{version.current++;setRows(null);setMessage('');setBusy(false);setObserved(null);setTruncated(false);setVisible(10);return()=>{version.current++;};},[context]);
 useEffect(()=>{if(topOnly)void load();},[context,read,topOnly]);
 useEffect(()=>{setMessage(value=>value===choiceMessage?'':value);},[savedKeyword]);
 async function load(){
  if(!read||busy||readDisabled)return;const ticket=++version.current,expected=context;setBusy(true);setRows(null);setObserved(null);setMessage('');setVisible(10);
  try{
   const value=await read({...scope});if(ticket!==version.current||latest.current!==expected)return;
   if(object(value)&&value.status==='unavailable'){setMessage(failure[String(value.reason)]??'실적을 불러오지 못했습니다. 다시 시도해 주세요.');return;}
   if(!object(value)||value.status!=='ready'||value.actorId!==identity.actorId||value.sessionId!==identity.sessionId||!Object.entries(scope).every(([k,v])=>value[k]===v)||value.period!=='last30days'||!Number.isSafeInteger(value.observedAtMs)||Number(value.observedAtMs)>Date.now()||Date.now()-Number(value.observedAtMs)>16*60*1000||typeof value.truncated!=='boolean'||!Array.isArray(value.rows)||value.rows.length>1000||!value.rows.every(validRow)||new Set(value.rows.map(x=>x.keyword)).size!==value.rows.length)throw Error('invalid_response');
   setRows([...value.rows].sort((a,b)=>(topOnly?b.clicks-a.clicks||b.impressions-a.impressions:b.impressions-a.impressions||b.clicks-a.clicks)||a.keyword.localeCompare(b.keyword,'ko')));setObserved(Number(value.observedAtMs));setTruncated(value.truncated);
  }catch{if(ticket===version.current&&latest.current===expected)setMessage('실적을 불러오지 못했습니다. 다시 시도해 주세요.');}
  finally{if(ticket===version.current&&latest.current===expected)setBusy(false);}
 }
 return <section className="keyword-performance" aria-label="키워드 실적">
  <div className="keyword-performance-heading"><div><h4>{topOnly?'상위 키워드 10개':'어떤 키워드로 광고가 보였나요?'}</h4><p>네이버애즈 · 최근 30일 · {topOnly?'클릭수 많은 순':'노출수 많은 순'}</p></div><button type="button" className="primary" disabled={!read||busy||readDisabled} aria-busy={busy} onClick={()=>void load()}>{busy?'불러오는 중…':'실적 불러오기'}</button></div>
  {!read&&<p role="status">실적 조회 연결을 준비하고 있습니다.</p>}
  {rows!==null&&(rows.length===0?<p role="status">최근 30일에 조회된 검색어 실적이 없습니다.</p>:<>
   <div className="keyword-candidates-table"><table><caption>키워드 실적 순위 · 광고 노출 위치와는 다릅니다.</caption><thead><tr><th scope="col">순위</th><th scope="col">키워드</th><th scope="col">노출</th><th scope="col">클릭</th>{!topOnly&&<><th scope="col">비용</th><th scope="col">직접전환율</th><th scope="col">대표 키워드</th></>}{onExclude&&<th scope="col">노출 제외</th>}</tr></thead><tbody>{rows.slice(0,visible).map((row,index)=><tr key={row.keyword} data-current={row.keyword===currentKeyword}><td>{index+1}</td><th scope="row">{row.keyword}</th><td>{row.impressions.toLocaleString('ko-KR')}</td><td>{row.clicks.toLocaleString('ko-KR')}</td>{!topOnly&&<><td>{row.cost.toLocaleString('ko-KR')}원</td><td>{row.directConversionRate===null?'—':`${row.directConversionRate.toLocaleString('ko-KR',{maximumFractionDigits:2})}%`}</td><td>{row.keyword===currentKeyword?<span className="keyword-current">현재 대표{savedKeyword!==undefined&&row.keyword!==savedKeyword?<small>저장 전</small>:null}</span>:<button type="button" disabled={disabled} onClick={()=>{onChoose?.(row.keyword);setMessage(choiceMessage);}}>대표로 선택</button>}</td></>}{onExclude&&<td><button type="button" disabled={disabled} onClick={()=>onExclude(row.keyword)}>삭제 요청</button></td>}</tr>)}</tbody></table></div>
   {!topOnly&&visible<rows.length&&<button type="button" onClick={()=>setVisible(n=>n+10)}>10개 더 보기</button>}
   <p className="keyword-performance-note">{topOnly?"네이버 검색어 실적 기준입니다.":"비용은 부가세 포함 · 전환은 네이버 제공 직접전환율입니다."}{truncated?' 최대 1,000개까지 조회됩니다.':''}</p>
  </>)}
  {observed!==null&&<small>조회 시각 {new Date(observed).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</small>}
  <p role="status" aria-live="polite">{message}</p>
 </section>;
}
