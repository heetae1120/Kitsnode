import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {OperationsSupervisorPanel} from '../renderer/operations-supervisor-panel';
declare global {interface Window{supervisorPanelRequest:(input:{action:string})=>Promise<unknown>}}
const api={request:(input:Parameters<import('../renderer/operations-supervisor-panel').OperationsSupervisorApi['request']>[0])=>window.supervisorPanelRequest(input)};
function Fixture(){const [revision,setRevision]=useState(0);return <><button onClick={()=>setRevision(n=>n+1)}>감독 화면 다시 열기</button><OperationsSupervisorPanel key={revision} identity={{actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'}} api={api}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
