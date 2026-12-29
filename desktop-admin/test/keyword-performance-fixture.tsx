import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {KeywordCandidates} from '../renderer/keyword-candidates';
import {KeywordOperations} from '../renderer/keyword-operations';
declare global{interface Window{keywordFixtureRead:(scope:Record<string,string>)=>Promise<unknown>; keywordFixtureCross:(request:Record<string,unknown>)=>Promise<unknown>;}}
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
function Fixture(){const [product,setProduct]=useState('nad-one'),[chosen,setChosen]=useState('기존 대표'),[running,setRunning]=useState(false);return <><button onClick={()=>setProduct(x=>x==='nad-one'?'nad-two':'nad-one')}>다른 상품</button><button onClick={()=>setRunning(x=>!x)}>운영 상태 전환</button><output aria-label="선택 키워드">{chosen}</output><KeywordCandidates scope={{connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:product}} identity={identity} read={scope=>window.keywordFixtureRead(scope)} disabled={running} currentKeyword={chosen} savedKeyword="기존 대표" onChoose={setChosen}/></>;}
const operations=new URLSearchParams(location.search).has('operations');
createRoot(document.getElementById('root')!).render(operations?
 <KeywordOperations scope={{connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'}} identity={identity} read={scope=>window.keywordFixtureRead(scope)} cross={{request:request=>window.keywordFixtureCross(request)}} editable/>:<Fixture/>);
