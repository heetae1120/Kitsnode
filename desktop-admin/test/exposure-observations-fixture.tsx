import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ExposureObservationsPanel} from '../renderer/exposure-observations-panel';
declare global{interface Window{exposureFixtureRead:()=>Promise<unknown>}}
function Fixture(){const [key,setKey]=useState(0);return <><button onClick={()=>setKey(n=>n+1)}>관측 기록 다시 읽기</button><ExposureObservationsPanel key={key} api={{read:()=>window.exposureFixtureRead()}} identity={{actorId:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'}} scope={{connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'}}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
