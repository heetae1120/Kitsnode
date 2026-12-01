import type {ComponentProps} from 'react';
import {AutobidProductSettingsPanel} from '../../src/components/agency/autobid-product-settings-panel';
import {AutobidProductBudgetStatus} from '../../src/components/agency/autobid-product-budget-status';
type Settings=ComponentProps<typeof AutobidProductSettingsPanel>;
type Budget=ComponentProps<typeof AutobidProductBudgetStatus>;
type Snapshot={requestLoadId:string;settings:Settings;budget:Budget};
type Selection={actorId:string;sessionId:string;connectionId:string;contextId:string;productId:string;latestLoadId:string};
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
// The host must freshly authorize all snapshots and invalidate them on every
// identity, connection, product or request change. IDs do not authorize access.
export function BiddingWorkspace({enabled=false,snapshot,selection}:{enabled?:boolean;snapshot?:Snapshot;selection?:Selection}){
 if(!enabled||!snapshot||!selection)return <p role="status">관리자와 광고주 상품 정보가 연결되지 않아 자동입찰 설정을 확인하거나 변경할 수 없습니다.</p>;
 const {settings:s,budget:b,requestLoadId}=snapshot;
 const id=selection.latestLoadId;
 if(!s||!b||!uuid(id)||id!==requestLoadId||s.settingsView.status!=='ready'||s.settingsView.loadId!==id||b.latestLoadId!==id||b.view.status!=='ready'||b.view.loadId!==id||s.actorId!==b.actorId||s.sessionId!==b.sessionId||s.connectionId!==b.connectionId||s.contextId!==b.contextId||s.productId!==b.productId||s.actorId!==selection.actorId||s.sessionId!==selection.sessionId||s.connectionId!==selection.connectionId||s.contextId!==selection.contextId||s.productId!==selection.productId)return <p role="status">최신 상품 정보를 확인하지 못했습니다. 다시 불러와 주세요.</p>;
 return <div key={`${s.actorId}:${s.sessionId}:${s.connectionId}:${s.contextId}:${s.productId}:${id}`}><AutobidProductSettingsPanel {...s} enabled/><AutobidProductBudgetStatus {...b} enabled/></div>;
}
