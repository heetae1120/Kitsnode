import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AutobidProductBudgetStatus} from '../../src/components/agency/autobid-product-budget-status';
const identity={actorId:'00000000-0000-4000-8000-000000000001',sessionId:'00000000-0000-4000-8000-000000000002',connectionId:'00000000-0000-4000-8000-000000000003',contextId:'00000000-0000-4000-8000-000000000004'};
const now=Date.parse('2026-12-01T03:00:00Z');
const view={...identity,status:'ready' as const,productId:'nad-example',loadId:'00000000-0000-4000-8000-000000000005',serverNowMs:now,dayKst:'2026-12-01',budgetWon:1000,running:false,stopReason:'budget' as const,stoppedOn:'2026-11-30',dataStatus:'current' as const,spendWon:950,asOfMs:now-60000,observedAtMs:now};
function App(){const [contextId,setContextId]=useState(identity.contextId);return <><button onClick={()=>setContextId(identity.sessionId)}>광고주 전환</button><AutobidProductBudgetStatus {...identity} contextId={contextId} enabled latestLoadId={view.loadId} clock={Date.now} productId="nad-example" productName="합성 상품" view={view}/></>}
createRoot(document.getElementById('root')!).render(<App/>);
