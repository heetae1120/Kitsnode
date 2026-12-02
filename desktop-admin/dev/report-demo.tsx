import {useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ConnectedPerformanceReport,type PerformanceReportsApi} from '../renderer/connected-performance-report';
import {DEMO_NOW,identity,connectionId,productId,scenarios,defaultCsv,parseCsv,makeSyntheticPreview} from './report-fixtures.mjs';
const hash=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
const session={status:async()=>({status:'authenticated',...identity})},now=()=>DEMO_NOW;
function Demo(){
 const [scenario,setScenario]=useState('growth'),[csv,setCsv]=useState(defaultCsv),[appliedCsv,setAppliedCsv]=useState(defaultCsv),[epoch,setEpoch]=useState(0),[view,setView]=useState<'analysis'|'report'>('analysis'),[error,setError]=useState('');
 const reports=useMemo<PerformanceReportsApi>(()=>{let calls=0,latest:{reportId:string;since:string;until:string}|null=null;
  return {generate:async input=>{if(scenario==='retry'&&++calls===1)return {status:'unavailable',reason:'rate_limited'};
    const value=await makeSyntheticPreview({scenario,csv:appliedCsv,since:input.since,until:input.until,hash});latest={reportId:value.reportId,since:input.since,until:input.until};return value;},
   save:async input=>{if(!latest||latest.reportId!==input.reportId)return {status:'unavailable'};
    const url=new URL('/report.html',location.origin);for(const [key,value]of Object.entries({scenario,csv:appliedCsv,since:latest.since,until:latest.until,reportId:latest.reportId}))url.searchParams.set(key,value);
    const a=document.createElement('a');a.href=url.href;a.download='KITSNODE-synthetic-report.html';document.body.append(a);a.click();a.remove();return {status:'saved'};
   }};
 },[scenario,appliedCsv,epoch]);
 const changeScenario=(value:string)=>{setError('');setScenario(value);setEpoch(x=>x+1);};
 const apply=()=>{try{parseCsv(csv);setAppliedCsv(csv);setScenario('custom');setEpoch(x=>x+1);setError('');}catch(e){setError(e instanceof Error?e.message:'CSV를 확인해 주세요.');}};
 return <><div className="demo-watermark" role="note"><strong>가상 데이터 전용 · 실제 유니킴 실적이 아닙니다</strong> · API·DB·실제 로그인·입찰 변경 없음</div><main className="demo-main"><header><p>KITSNODE 로컬 테스트</p><h1>임의 광고 데이터로 분석·보고서 확인</h1><p>실제 프로그램의 성과 화면을 재사용합니다. 기준일은 2026-11-23이며 기본 조회 기간은 11월 17~23일입니다.</p></header>
  <section className="demo-controls" aria-label="가상 데이터 설정"><label>테스트 시나리오<select value={scenario} onChange={e=>changeScenario(e.target.value)}>{Object.entries(scenarios).map(([key,name])=><option value={key} key={key}>{name}</option>)}</select></label><div className="demo-view"><button type="button" aria-pressed={view==='analysis'} onClick={()=>setView('analysis')}>광고 분석 화면</button><button type="button" aria-pressed={view==='report'} onClick={()=>setView('report')}>광고주 보고서 화면</button></div><p>시나리오 선택 후 아래 조회 버튼을 누르세요. ‘실패 후 재시도’는 첫 조회만 실패하며 다시 누르면 성공합니다.</p><details><summary>CSV로 임의값 입력</summary><p>날짜별 최대 7행입니다. 숫자에 천 단위 쉼표를 넣지 마세요. 빈칸 또는 - 는 확인 불가이며 0과 구분합니다.</p><label>임의 광고 데이터 CSV<textarea value={csv} onChange={e=>setCsv(e.target.value)} rows={9} spellCheck={false}/></label><button type="button" onClick={apply}>CSV 적용</button>{error&&<p role="alert">{error}</p>}</details></section>
  <ConnectedPerformanceReport key={`${scenario}:${epoch}`} identity={identity} connectionId={connectionId} productId={productId} productName="가상 상품 A · 실제 광고 데이터 아님" session={session} reports={reports} view={view} now={now}/>
  <footer>입력 내용은 탭 메모리에서 사용하며 HTML 저장 시 합성 CSV와 조회 조건을 이 PC의 로컬 서버로만 전달합니다. HTML 저장은 브라우저 다운로드이며 실제 광고주에게 자동 전달되지 않습니다. 시간별 데이터는 임의로 생성하지 않습니다.</footer>
 </main></>;
}
createRoot(document.getElementById('demo-root')!).render(<Demo/>);
