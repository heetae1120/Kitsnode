import {useEffect, useState} from 'react';
import {AdvertiserRequestPanel} from '../../src/components/agency/advertiser-request-panel';
import type {AdvertiserRequest} from '../../src/lib/advertiser-request';
import {AdvertiserRequestImport} from './advertiser-request-import';

type Identity = {actorId:string; sessionId:string; scopeId:string};
type Account = {scopeId:string; name:string};
type Ready = Identity & {status:'ready'; loadId:string; revision:number; preferences:unknown|null};
type Adapter = {
  identity: {actorId:string; sessionId:string};
  accounts: readonly Account[];
  load:(scopeId:string)=>Promise<Ready | {status:'unavailable'}>;
  save:(request:Identity & {expectedRevision:number; operationId:string; preferences:AdvertiserRequest})=>Promise<{status:'saved'; revision:number}|{status:'conflict'|'unavailable'}>;
};
const uuid = (v:unknown):v is string => typeof v==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const nameOK = (v:unknown):v is string => typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v);

/** Injected adapters must authenticate and authorize on the server for every operation. */
export function RequestWorkspace({adapter}:{adapter?:Adapter}) {
  const [selected,setSelected]=useState('');
  const [view,setView]=useState<Ready | {status:'loading'|'unavailable'}>({status:'unavailable'});
  const [refresh,setRefresh]=useState(0);
  const identity=adapter?.identity;
  const valid=uuid(identity?.actorId)&&uuid(identity?.sessionId)&&Array.isArray(adapter?.accounts)&&adapter.accounts.length<=100&&typeof adapter.load==='function'&&typeof adapter.save==='function';
  const accounts = valid ? adapter!.accounts.filter((x,i,a)=>x&&uuid(x.scopeId)&&nameOK(x.name)&&a.findIndex(y=>y?.scopeId===x.scopeId)===i) : [];
  const account=accounts.find(x=>x.scopeId===selected);
  useEffect(()=>{
    let active=true;
    setView({status:'unavailable'});
    if (!valid || !account || !adapter) return ()=>{active=false};
    setView({status:'loading'});
    Promise.resolve().then(()=>adapter.load(account.scopeId)).then(result=>{if(active)setView(result)}).catch(()=>{if(active)setView({status:'unavailable'})});
    return ()=>{active=false};
  },[adapter,valid,account?.scopeId,identity?.actorId,identity?.sessionId,refresh]);
  if (!valid || !adapter || !identity) return <p role="status">관리자와 광고주 정보가 연결되지 않아 요청사항을 편집할 수 없습니다.</p>;
  return <section aria-label="광고주 요청사항 관리">
    <label>광고주 선택<select value={account ? selected : ''} onChange={event=>{setView({status:'loading'});setSelected(event.target.value)}}><option value="">광고주를 선택하세요</option>{accounts.map(a=><option key={a.scopeId} value={a.scopeId}>{a.name}</option>)}</select></label>
    {account && <><button type="button" onClick={()=>setRefresh(n=>n+1)}>요청사항 다시 불러오기</button>{view.status==='ready'&&view.scopeId===account.scopeId&&view.actorId===identity.actorId&&view.sessionId===identity.sessionId&&<AdvertiserRequestImport key={`${identity.actorId}:${identity.sessionId}:${account.scopeId}:${view.loadId}`} scopeId={account.scopeId} advertiserName={account.name} save={async preferences=>{const result=await adapter.save({...identity,scopeId:account.scopeId,expectedRevision:view.revision,operationId:globalThis.crypto.randomUUID(),preferences});if(result.status==='saved'){setRefresh(n=>n+1);return true;}return false;}}/>}<AdvertiserRequestPanel enabled actorId={identity.actorId} sessionId={identity.sessionId} scopeId={account.scopeId} advertiserName={account.name} view={view} save={adapter.save}/></>}
  </section>;
}
