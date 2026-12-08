import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {SimpleAutobidSettings} from '../renderer/simple-autobid-settings';
import type {ProductSettings} from '../../src/components/agency/autobid-product-settings-panel';

const initial:ProductSettings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:5000,windows:[{day:0,startMinute:540,endMinute:600,pcRank:1,mobileRank:1,maxBid:1000},{day:1,startMinute:855,endMinute:1005,pcRank:2,mobileRank:3,maxBid:800}]};
declare global {interface Window{scheduleResults:{saved:unknown[];dirty:number}}}
window.scheduleResults={saved:[],dirty:0};
function Fixture(){const [mode,setMode]=useState('custom'),[locked,setLocked]=useState(false);return <><button onClick={()=>setMode(mode==='custom'?'new':'custom')}>다른 상품 선택</button><button onClick={()=>setLocked(x=>!x)}>실행 상태 전환</button><SimpleAutobidSettings key={mode} connectionId="33333333-3333-4333-8333-333333333333" productId="nad-fixture" productName="합성 일정 상품" initial={mode==='custom'?initial:null} revision={mode==='custom'?1:0} disabled={locked} onDirty={()=>{window.scheduleResults.dirty++;}} save={async input=>{window.scheduleResults.saved.push(input);return {status:'saved',revision:2};}}/></>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
