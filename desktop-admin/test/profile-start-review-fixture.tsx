import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ProfileExecutionPanel} from '../renderer/profile-execution-panel';
import {CrossExclusionPanel} from '../renderer/cross-exclusion-panel';
declare global{interface Window{reviewFixtureRequest:(channel:string,input:Record<string,unknown>)=>Promise<unknown>;}}
const identity={actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'},connectionId='33333333-3333-4333-8333-333333333333';
const cross={request:(x:Record<string,unknown>)=>window.reviewFixtureRequest('cross',x)},profiles={request:(x:Record<string,unknown>)=>window.reviewFixtureRequest('profiles',x)},scheduleStatus={status:(x:Record<string,unknown>)=>window.reviewFixtureRequest('schedule',x)},execution={start:(x:Record<string,unknown>)=>window.reviewFixtureRequest('start',x)};
function Fixture(){const [group,setGroup]=useState('grp-one'),[started,setStarted]=useState(0),[managed,setManaged]=useState(false);return <main><button onClick={()=>setGroup(x=>x==='grp-one'?'grp-two':'grp-one')}>다른 그룹으로 이동</button><button onClick={()=>setManaged(x=>!x)}>광고 일정 관리 설정 전환</button><output aria-label="시작 확인 횟수">{started}</output><CrossExclusionPanel api={cross} profiles={profiles} identity={identity} connectionId={connectionId} campaignId="cmp-one"/><ProfileExecutionPanel api={execution} scheduleStatus={scheduleStatus} identity={identity} scope={{connectionId,campaignId:'cmp-one',groupId:group,productId:'nad-one'}} profileId="44444444-4444-4444-8444-444444444444" revision={2} selected endAction={managed?'stop_ad':'bid_only'} supported disabled={false} onStarted={()=>setStarted(n=>n+1)}/></main>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
