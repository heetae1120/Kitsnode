'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {saveMemberReturn} from '@/lib/member-return';
import {startAdvertiserLoginForMember} from '@/lib/naver-invite-extension.mjs';
import {createInviteConsentClient} from '@/lib/invite-consent-client.mjs';
import {approveInviteProofCandidate} from '@/lib/invite-proof-web-candidate.mjs';
import {confirmNaverInvitePolicy} from '@/lib/naver-invite-policy-client.mjs';
import {NAVER_INVITE_POLICY_ITEMS,NAVER_INVITE_POLICY_AGREEMENT} from '@/lib/naver-invite-policy.mjs';
import {StoreButton, StoreCard} from './store-ui';
import {AdPolicyDialog, type PolicyDocument} from './ad-policy-dialog';
import type {AdConnectionTransport} from '@/lib/ad-connection-transport.mjs';
import {ManualInviteRequest} from './manual-invite-request';

const consentClient=createInviteConsentClient({enabled:process.env.NEXT_PUBLIC_AD_INVITE_CONSENT_ENABLED==='true',version:process.env.NEXT_PUBLIC_AD_INVITE_CONSENT_VERSION,policyDigest:process.env.NEXT_PUBLIC_AD_INVITE_POLICY_DIGEST,policyUrl:process.env.NEXT_PUBLIC_AD_INVITE_POLICY_URL,disclosureUrl:process.env.NEXT_PUBLIC_AD_INVITE_DISCLOSURE_URL});
const proofVersion = process.env.NEXT_PUBLIC_AD_INVITE_CONSENT_VERSION || '';
const proofDigest = process.env.NEXT_PUBLIC_AD_INVITE_POLICY_DIGEST || '';
const publishedExtensionId = process.env.NEXT_PUBLIC_NAVER_INVITE_EXTENSION_ID || '';
const testExtensionId = process.env.NEXT_PUBLIC_AD_INVITE_TEST_EXTENSION_ID || '';
const testModeConfigured = process.env.NEXT_PUBLIC_AD_INVITE_TEST_ENABLED === 'true' && /^[a-p]{32}$/.test(testExtensionId);
const directDiscoveryEnabled = process.env.NEXT_PUBLIC_AD_ACCOUNT_DISCOVERY_ENABLED === 'true' && /^[a-p]{32}$/.test(publishedExtensionId);
const extensionStoreUrl = 'https://chromewebstore.google.com/detail/ciohpfgnccmnpbldolbfediamifaiocf?hl=ko';
// Incomplete build configuration must not expose a nonfunctional invitation flow.
const publishedProofEnabled = process.env.NEXT_PUBLIC_AD_INVITE_PROOF_ENABLED === 'true' && Boolean(consentClient) && /^[a-p]{32}$/.test(publishedExtensionId);

type Connection = {requestId: string; adAccountId: string; status: string};
const statusLabels: Record<string,string> = {
  pending_review:'연결 확인 대기',
  read_connected:'광고 정보 조회 가능',
  disconnected:'연결 해제',
};

/** When no server transport is configured, no member data is submitted. */
export function AdConnectionPanel({transport,onRefresh,onManualStatusChange,manualEntry=false}: {transport?: AdConnectionTransport; onRefresh?: () => void; onManualStatusChange?: (status:'none'|'pending_review'|'matched'|null)=>void; manualEntry?: boolean}) {
  const [testMode,setTestMode]=useState(false);
  const inviteExtensionId=testMode?testExtensionId:publishedExtensionId;
  const proofEnabled=Boolean(consentClient)&&(testMode||publishedProofEnabled);
  const [currentUser,setCurrentUser] = useState<string|null>(null);
  const signedIn = Boolean(currentUser);
  const [checking,setChecking] = useState(true);
  const [accountId,setAccountId] = useState('');
  const [connections,setConnections] = useState<Connection[]>([]);
  const [connectionsLoaded,setConnectionsLoaded] = useState(false);
  const [message,setMessage] = useState('');
  const [requestFeedback,setRequestFeedback] = useState<{tone:'success'|'info'|'error';text:string}|null>(null);
  const [busy,setBusy] = useState(false);
  const [refreshKey,setRefreshKey] = useState(0);
  const [consentAccount,setConsentAccount]=useState('');
  const [consentAccepted,setConsentAccepted]=useState(false);
  const [naverPolicyAccepted,setNaverPolicyAccepted]=useState(false);
  const [savedConsent,setSavedConsent]=useState<{consentId:string;accountId:string;userId:string;expiresAt:number}|null>(null);
  const consentAccountRef=useRef('');
  const proofRef=useRef<AbortController|null>(null);
  const [consentBusy,setConsentBusy]=useState(false);
  const [consentMessage,setConsentMessage]=useState('');
  const [policyDocument,setPolicyDocument]=useState<PolicyDocument|null>(null);
  const [openingExtension,setOpeningExtension] = useState(false);
  const [discovering,setDiscovering] = useState(false);
  const [extensionMessage,setExtensionMessage] = useState('');
  const lock = useRef(false);
  const extensionLock = useRef(false);
  const userRef = useRef<string|null>(null);
  const activeRef = useRef<AbortController|null>(null);
  const authRef = useRef<ReturnType<typeof memberBrowserClient>>(null);

  useEffect(()=>{
    let active=true;
    const client=memberBrowserClient();
    authRef.current=client;
    if(!client){setChecking(false);return;}
    let authVersion=0;
    const apply=(userId:string|null)=>{
      authVersion++;
      if(userRef.current!==userId){
        activeRef.current?.abort(); activeRef.current=null; proofRef.current?.abort(); proofRef.current=null; consentAccountRef.current=''; setSavedConsent(null);
        lock.current=false;setBusy(false);setConnections([]);setConnectionsLoaded(false);setMessage('');setAccountId('');setExtensionMessage('');setConsentAccount('');setConsentAccepted(false);setNaverPolicyAccepted(false);setConsentBusy(false);setConsentMessage('');setDiscovering(false);setOpeningExtension(false);
        userRef.current=userId;
      }
      setCurrentUser(userId);setChecking(false);
    };
    const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{if(active)apply(session?.user?.id ?? null);});
    const initialVersion=authVersion;
    void client.auth.getSession().then(({data})=>{if(active && authVersion===initialVersion)apply(data.session?.user?.id ?? null);}).catch(()=>{if(active && authVersion===initialVersion)setChecking(false);});
    return ()=>{active=false;subscription.unsubscribe();proofRef.current?.abort();activeRef.current?.abort();activeRef.current=null;authRef.current=null;userRef.current=null;};
  },[]);

  useEffect(()=>{
    if(!signedIn || !transport) return;
    const userId=userRef.current;
    const controller=new AbortController();
    activeRef.current?.abort();activeRef.current=controller;
    void (async()=>{
      try {
        const session=await authRef.current?.auth.getSession();
        const token=session?.data.session?.access_token;
        if(!token || !userId || session?.data.session?.user.id!==userId || userRef.current!==userId || controller.signal.aborted) return;
        const result=await transport.list(token,controller.signal);
        if(!controller.signal.aborted && userRef.current===userId && Array.isArray(result.connections)){setConnections(result.connections.filter(x=>typeof x.adAccountId==='string' && /^[1-9]\d{0,15}$/.test(x.adAccountId) && typeof x.status==='string'));setConnectionsLoaded(true);}
      } catch {if(!controller.signal.aborted && userRef.current===userId){setConnectionsLoaded(false);setMessage('연결 상태를 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.');}}
    })();
    return ()=>{controller.abort();if(activeRef.current===controller)activeRef.current=null;};
  },[currentUser,transport,refreshKey]);

  useEffect(()=>{
    if(!savedConsent)return;
    const timeout=window.setTimeout(()=>{setSavedConsent(null);setConsentMessage('연결을 시작하려면 동의를 다시 확인해 주세요.');},Math.max(0,savedConsent.expiresAt-Date.now()));
    return ()=>window.clearTimeout(timeout);
  },[savedConsent]);

  async function discoverAccount() {
    const owner=userRef.current,client=authRef.current;
    if(!(proofEnabled||directDiscoveryEnabled)||!owner||!client||!transport||openingExtension||busy)return;
    const runtime=(window as unknown as {chrome?:{runtime?:{sendMessage(id:string,message:Record<string,string>):Promise<unknown>}}}).chrome?.runtime;
    if(!runtime?.sendMessage){setExtensionMessage('확장 프로그램을 설치하거나 최신 버전으로 업데이트해 주세요.');return;}
    const controller=new AbortController();proofRef.current?.abort();proofRef.current=controller;
    const nonce=window.crypto.randomUUID();setAccountId('');consentAccountRef.current='';setConsentAccount('');setSavedConsent(null);setConsentAccepted(false);setNaverPolicyAccepted(false);setOpeningExtension(true);setDiscovering(true);setExtensionMessage('이 버튼으로 새로 열린 네이버애즈 탭에서 로그인한 뒤, 광고계정 목록의 ‘바로가기’를 눌러 주세요.');
    try {
      const session=await client.auth.getSession(),token=session.data.session?.access_token;
      if(!token||session.data.session?.user.id!==owner||userRef.current!==owner)throw Error('session_changed');
      const start=await runtime.sendMessage(inviteExtensionId,{type:'kitsnode.account.start.v1',nonce}) as {status?:string};
      if(start?.status!=='started')throw Error('unavailable');
      for(let i=0;i<600&&!controller.signal.aborted;i++){
        await new Promise(resolve=>setTimeout(resolve,1000));
        if(userRef.current!==owner||controller.signal.aborted) return;
        const current=await client.auth.getSession();
        if(current.data.session?.access_token!==token||current.data.session.user.id!==owner)throw Error('session_changed');
        const result=await runtime.sendMessage(inviteExtensionId,{type:'kitsnode.account.get.v1',nonce}) as {status?:string;accountId?:string};
        if(result?.status==='selected'&&/^[1-9]\d{0,15}$/.test(result.accountId||'')){
          setAccountId(result.accountId!);
          await registerDiscoveredAccount(result.accountId!);
          return;
        }
        if(result?.status!=='selecting')throw Error('unavailable');
      }
      if(!controller.signal.aborted)setExtensionMessage('계정 선택 시간이 만료됐습니다. 다시 시도해 주세요.');
    }catch{if(!controller.signal.aborted&&userRef.current===owner)setExtensionMessage('계정을 확인하지 못했습니다. 확장 프로그램과 로그인 상태를 확인해 주세요.');}
    finally{if(proofRef.current===controller){proofRef.current=null;setOpeningExtension(false);setDiscovering(false);}}
  }

  function cancelAccountDiscovery() {
    proofRef.current?.abort();proofRef.current=null;setOpeningExtension(false);setDiscovering(false);
    setExtensionMessage('계정 확인을 중단했습니다. 다시 시작하면 새로 열린 네이버 탭에서 계정을 선택해 주세요.');
  }

  async function registerDiscoveredAccount(discoveredId?:string) {
    const owner=userRef.current,client=authRef.current,selected=discoveredId||accountId;
    if(!(proofEnabled||directDiscoveryEnabled)||!owner||!client||!transport||busy||(openingExtension&&!discoveredId)||!/^[1-9]\d{0,15}$/.test(selected))return;
    const controller=new AbortController();activeRef.current?.abort();activeRef.current=controller;setBusy(true);setMessage('');
    try{
      const session=await client.auth.getSession(),token=session.data.session?.access_token;
      if(!token||session.data.session?.user.id!==owner||userRef.current!==owner)throw Error('session_changed');
      let list=await transport.list(token,controller.signal);
      if(!list.connections.some(c=>c.adAccountId===selected&&c.status!=='disconnected')){
        const result=await transport.request(token,selected,controller.signal);
        if(result.status!=='pending_review')throw Error('invalid_response');
        list=await transport.list(token,controller.signal);
      }
      if(controller.signal.aborted||userRef.current!==owner||!list.connections.some(c=>c.adAccountId===selected&&c.status!=='disconnected'))throw Error('invalid_response');
      setConnections(list.connections);consentAccountRef.current=selected;setConsentAccount(selected);setConsentAccepted(false);setNaverPolicyAccepted(false);setSavedConsent(null);setMessage(proofEnabled?'광고계정을 확인했습니다. 사전 동의를 진행해 주세요.':'광고계정을 등록했습니다. 초대 수락과 연결 확인은 별도로 진행됩니다.');setExtensionMessage('');onRefresh?.();
    }catch{if(!controller.signal.aborted&&userRef.current===owner){setMessage('광고계정을 등록하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.');setExtensionMessage('광고계정 등록에 실패했습니다.');}}
    finally{if(activeRef.current===controller){activeRef.current=null;setBusy(false);}}
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(lock.current || !transport || !signedIn || !connectionsLoaded) return;
    const adAccountId=accountId.trim();
    if(!/^[1-9]\d{0,15}$/.test(adAccountId)){setRequestFeedback({tone:'error',text:'광고 계정 ID를 숫자로 입력해 주세요.'});return;}
    const existing=connections.filter(c=>c.adAccountId===adAccountId && c.status!=='disconnected');
    if(existing.length){setRequestFeedback({tone:'info',text:existing.some(c=>c.status==='read_connected')?'이미 연결된 광고계정입니다. 아래 연결 현황에서 확인해 주세요.':'이미 연결 확인을 요청한 광고계정입니다. 아래 연결 현황에서 진행 상태를 확인해 주세요.'});return;}
    const userId=userRef.current;
    const controller=new AbortController();activeRef.current?.abort();activeRef.current=controller;
    lock.current=true;setBusy(true);setMessage('');setRequestFeedback(null);
    try {
      const session=await authRef.current?.auth.getSession();
      const token=session?.data.session?.access_token;
      if(!token || !userId || session?.data.session?.user.id!==userId || userRef.current!==userId || controller.signal.aborted) throw new Error('session_changed');
      const result=await transport.request(token,adAccountId,controller.signal);
      if(controller.signal.aborted || userRef.current!==userId) return;
      if(result?.status!=='pending_review') throw new Error('invalid_response');
      setRefreshKey(previous=>previous+1);
      setRequestFeedback({tone:'success',text:'연결 확인 요청이 접수되었습니다. 담당자가 권한을 확인한 뒤 연결합니다.'});
      onRefresh?.();
    } catch (error) {if(!controller.signal.aborted && userRef.current===userId){const code=error instanceof Error?error.message:'';const text:Record<string,string>={request_invalid:'광고 계정 ID를 확인하고 다시 입력해 주세요.',session_expired:'로그인 상태가 만료되었습니다. 다시 로그인한 뒤 요청해 주세요.',request_forbidden:'연결 요청 권한을 확인하지 못했습니다. 로그인과 회원 동의 상태를 확인해 주세요.',request_conflict:'이미 처리 중인 요청이 있을 수 있습니다. 아래 연결 현황을 새로고침해 확인해 주세요.',rate_limited:'요청이 많아 잠시 후 다시 시도해 주세요.'};setRequestFeedback({tone:'error',text:text[code]||'요청 결과를 확인하지 못했습니다. 중복 요청을 피하려면 아래 연결 현황을 새로고침해 확인해 주세요.'});}}
    finally {if(activeRef.current===controller){activeRef.current=null;lock.current=false;setBusy(false);}}
  }

  async function recordConsent(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const owner=userRef.current, client=authRef.current, selected=consentAccount;
    if(!consentClient||!consentAccepted||(proofEnabled&&!naverPolicyAccepted)||consentBusy||openingExtension||!owner||!client||!connections.some(c=>c.adAccountId===selected&&c.status!=='disconnected'))return;
    const controller=new AbortController(),expiresAt=Date.now()+600000;activeRef.current?.abort();activeRef.current=controller;setSavedConsent(null);setConsentBusy(true);setConsentMessage('');
    try {const session=await client.auth.getSession();const token=session.data.session?.access_token;
      if(!token||session.data.session?.user.id!==owner||userRef.current!==owner||controller.signal.aborted)throw Error('session_changed');
      const recorded=await consentClient.record(token,selected,controller.signal);
      if(proofEnabled){
        if(controller.signal.aborted||userRef.current!==owner||consentAccountRef.current!==selected)throw Error('session_changed');
        const policyConfirmed=await confirmNaverInvitePolicy({token,consentId:recorded.consentId,signal:controller.signal});
        const latest=await client.auth.getSession();
        if(!policyConfirmed||latest.data.session?.access_token!==token||latest.data.session?.user.id!==owner||controller.signal.aborted||consentAccountRef.current!==selected||userRef.current!==owner)throw Error('policy_unconfirmed');
      }
      if(!controller.signal.aborted&&userRef.current===owner&&consentAccountRef.current===selected){setSavedConsent({consentId:recorded.consentId,accountId:selected,userId:owner,expiresAt});setConsentAccepted(false);setNaverPolicyAccepted(false);setConsentMessage(proofEnabled?'동의를 저장했습니다. 10분 안에 초대를 시작해 주세요. 초대는 아직 발송되지 않았습니다.':'사전 동의를 저장했습니다. 이 동의는 저장 후 10분간 유효하며, 만료되면 다시 저장해야 합니다. 확장프로그램 자동 초대는 아직 연결되지 않아 초대가 발송되지 않았습니다.');}
    }catch {if(!controller.signal.aborted&&userRef.current===owner)setConsentMessage(proofEnabled?'동의 및 네이버 정책 확인을 완료하지 못했습니다. 기존 동의는 저장되었을 수 있으며 초대는 발송되지 않았습니다. 로그인 상태를 확인한 뒤 다시 시도해 주세요.':'사전 동의를 저장하지 못했습니다. 로그인과 키츠노드 이용약관·개인정보 동의 상태를 확인한 뒤 다시 시도해 주세요.');}
    finally {if(activeRef.current===controller){activeRef.current=null;setConsentBusy(false);}}
  }

  async function startConsentedInvitation() {
    if(!proofEnabled || extensionLock.current || !savedConsent || openingExtension || !authRef.current || userRef.current!==savedConsent.userId || consentAccountRef.current!==savedConsent.accountId) return;
    if(Date.now()>=savedConsent.expiresAt){setSavedConsent(null);setConsentMessage('연결을 시작하려면 동의를 다시 확인해 주세요.');return;}
    const {consentId,accountId,userId}=savedConsent, client=authRef.current;
    if(!connections.some(c=>c.adAccountId===accountId&&c.status!=='disconnected'))return;
    const controller=new AbortController();extensionLock.current=true;proofRef.current?.abort();proofRef.current=controller;setSavedConsent(null);setOpeningExtension(true);setExtensionMessage('확장프로그램과 광고계정을 확인하고 있습니다.');
    try {
      const runtime=(window as unknown as {chrome?:{runtime?:{sendMessage(id:string,message:Record<string,string>):Promise<unknown>}}}).chrome?.runtime;
      const result=await approveInviteProofCandidate({consentId,accountId,consentVersion:proofVersion,policyDigest:proofDigest,nonce:window.crypto.randomUUID(),extension:inviteExtensionId,runtime,getSession:()=>client.auth.getSession(),isCurrent:id=>userRef.current===id&&consentAccountRef.current===accountId,userId,signal:controller.signal});
      if(!controller.signal.aborted&&userRef.current===userId)setExtensionMessage(result.status==='approved'?'확장프로그램에 실행 신호를 전달했습니다. 초대와 수락 및 연결 확인은 별도로 진행됩니다.':'연결을 완료하지 못했습니다. 네이버 화면과 연결 상태를 확인한 뒤 다시 동의해 주세요.');
    } catch {if(!controller.signal.aborted&&userRef.current===userId)setExtensionMessage('결과를 확인하지 못했습니다. 네이버 화면과 연결 상태를 확인한 뒤 다시 동의해 주세요.');}
    finally {extensionLock.current=false;if(proofRef.current===controller){proofRef.current=null;setOpeningExtension(false);}}
  }

  async function openAdvertiserLogin() {
    if(extensionLock.current || !signedIn) return;
    const owner=userRef.current,client=authRef.current;
    if(!owner || !client) return;
    extensionLock.current=true;setOpeningExtension(true);setExtensionMessage('');
    try {
      const browser=window as unknown as {chrome?: {runtime?: {sendMessage(extensionId:string,message:{type:string;nonce:string}):Promise<unknown>}}};
      const result=await startAdvertiserLoginForMember({getSession:()=>client.auth.getSession(),currentUserId:owner,isCurrent:id=>userRef.current===id,extensionId:inviteExtensionId,runtime:browser.chrome?.runtime,crypto:window.crypto,consent:true});
      if(userRef.current!==owner) return;
      setExtensionMessage(result.status==='opened' ? '네이버애즈를 열었습니다. 광고주 계정으로 로그인하고 초대 진행 상태를 직접 확인해 주세요.' : '확장 프로그램을 열지 못했습니다. 아래 수동 연결 안내를 이용해 주세요.');
    } catch {if(userRef.current===owner)setExtensionMessage('확장 프로그램을 열지 못했습니다. 아래 수동 연결 안내를 이용해 주세요.');}
    finally {extensionLock.current=false;setOpeningExtension(false);}
  }

  async function disconnect(connection: Connection) {
    if(lock.current || !transport || !signedIn) return;
    if(!window.confirm(`광고 계정 ${connection.adAccountId}의 키츠노드 연결을 해제할까요? 네이버에서 부여한 권한은 직접 해제해야 합니다.`)) return;
    const userId=userRef.current;
    const controller=new AbortController();activeRef.current?.abort();activeRef.current=controller;
    lock.current=true;setBusy(true);setMessage('');
    try {
      const session=await authRef.current?.auth.getSession();
      const token=session?.data.session?.access_token;
      if(!token || !userId || session?.data.session?.user.id!==userId || userRef.current!==userId || controller.signal.aborted) throw new Error('session_changed');
      await transport.disconnect(token,connection.requestId,controller.signal);
      if(controller.signal.aborted || userRef.current!==userId) return;
      setConnections(previous=>previous.map(item=>item.requestId===connection.requestId ? {...item,status:'disconnected'} : item));
      setMessage('키츠노드 연결을 해제했습니다. 네이버에서 부여한 권한은 광고주가 직접 해제해 주세요.');
      onRefresh?.();
    } catch {if(!controller.signal.aborted && userRef.current===userId)setMessage('해제 결과를 확인하지 못했습니다. 연결 상태를 다시 확인해 주세요.');}
    finally {if(activeRef.current===controller){activeRef.current=null;lock.current=false;setBusy(false);}}
  }

  const consentSection = <section className="ad-consent-section">{!proofEnabled&&<h3>광고계정 연결 사전 동의</h3>}
      <p>광고계정 연결과 성과 정보 조회를 위해 아래 내용을 확인해 주세요.</p>
      {consentClient&&signedIn&&connections.some(c=>c.status!=='disconnected')?<form onSubmit={recordConsent}>
        {proofEnabled?<p>선택한 광고계정: <strong>{consentAccount||'계정 확인 필요'}</strong></p>:<><label htmlFor="consent-account">동의할 광고계정</label><select id="consent-account" value={consentAccount} onChange={e=>{proofRef.current?.abort();proofRef.current=null;setOpeningExtension(false);consentAccountRef.current=e.target.value;setConsentAccount(e.target.value);setSavedConsent(null);setConsentAccepted(false);setNaverPolicyAccepted(false);setConsentMessage('');setExtensionMessage('');}} disabled={consentBusy}><option value="">계정을 선택하세요</option>{[...new Set(connections.filter(c=>c.status!=='disconnected').map(c=>c.adAccountId))].map(id=><option key={id} value={id}>{id}</option>)}</select></>}
        <p>안전한 연결을 위해 동의 저장 후 10분 안에 시작해 주세요. {proofEnabled?'동의 저장만으로 초대가 발송되지 않습니다.':'확장프로그램 자동 초대는 아직 연결되지 않아 동의 저장만으로 초대가 발송되지 않습니다.'}</p>
        <div className="ad-consent-purpose"><strong>키츠노드 사전 동의</strong><p>광고계정 연결과 성과 정보 조회에 관한 동의입니다.</p><button type="button" className="store-text-link" onClick={()=>setPolicyDocument({title:'키츠노드 광고계정 연결 및 데이터 분석 사전 동의',url:consentClient.disclosureUrl,kind:'disclosure'})}>키츠노드 사전 동의 내용 보기</button><label><input type="checkbox" checked={consentAccepted} onChange={e=>{setSavedConsent(null);setConsentAccepted(e.target.checked);}} disabled={!consentAccount||consentBusy||openingExtension}/> 선택한 계정의 키츠노드 사전 동의 내용을 확인하고 동의합니다.</label></div>
        {!proofEnabled&&<p><button type="button" className="store-text-link" onClick={()=>setPolicyDocument({title:'네이버 운영정책',url:consentClient.policyUrl,kind:'policy'})}>네이버 운영정책 보기</button></p>}
        {proofEnabled&&<section className="ad-consent-purpose" aria-labelledby="naver-invite-policy-title"><strong>네이버 회원 초대 정책 동의</strong><p>네이버 초대 시 개인정보 제공과 회원 관리에 관한 동의입니다.</p><details className="ad-policy-details"><summary id="naver-invite-policy-title">네이버 회원 초대 정책 보기</summary><p>네이버 회원 초대 화면에 표시되는 내용입니다. 변경되면 다시 확인이 필요합니다.</p><ol>{NAVER_INVITE_POLICY_ITEMS.map((item)=><li key={item}>{item}</li>)}</ol><button type="button" className="store-text-link" onClick={()=>setPolicyDocument({title:'네이버 운영정책',url:consentClient.policyUrl,kind:'policy'})}>네이버 운영정책 보기</button></details><label><input type="checkbox" checked={naverPolicyAccepted} onChange={e=>{setSavedConsent(null);setNaverPolicyAccepted(e.target.checked);}} disabled={!consentAccount||consentBusy||openingExtension}/> {NAVER_INVITE_POLICY_AGREEMENT}</label></section>}
        <StoreButton type="submit" disabled={!consentAccepted||(proofEnabled&&!naverPolicyAccepted)||!consentAccount||consentBusy||openingExtension}>{consentBusy?'저장 중…':'사전 동의 저장'}</StoreButton>
        {consentMessage&&<p role="status">{consentMessage}</p>}
      </form>:<p>{consentClient && signedIn ? '연결할 광고계정을 확인한 뒤 사전 동의를 저장할 수 있습니다.' : '로그인과 광고계정 확인 후 사전 동의를 저장할 수 있습니다.'}</p>}
    </section>;

  const active=connections.filter(c=>c.status!=='disconnected'&&/^[1-9]\d{0,15}$/.test(c.adAccountId));
  const summary=checking?'로그인 확인 중':!signedIn?'로그인 후 확인':!connectionsLoaded?'연결 상태 확인 중':active.length===0?'연결된 광고계정이 없습니다':active.length===1?`계정 ${active[0].adAccountId} · ${statusLabels[active[0].status]||'확인 필요'}`:`계정 ${active.length}개 · 연결 완료 ${active.filter(c=>c.status==='read_connected').length}개`;
  if(manualEntry)return <StoreCard><h2>광고계정 연결 확인 요청</h2><p>자동 확인 기능을 준비하는 동안 이용할 수 있는 별도 요청 화면입니다.</p>
    {checking?<p>로그인 상태를 확인하고 있어요.</p>:!signedIn?<Link href="/store/login/" onClick={saveMemberReturn}>로그인 후 연결하기</Link>:<form onSubmit={submit}><label htmlFor="manual-ad-account-id">광고 계정 ID</label><input id="manual-ad-account-id" inputMode="numeric" autoComplete="off" maxLength={16} value={accountId} onChange={e=>{setAccountId(e.target.value);setRequestFeedback(null);}} disabled={!transport||busy} placeholder="예: 1234567"/><p>네이버애즈 광고계정 주소의 /ad-accounts/ 뒤 숫자입니다. 비밀번호나 API 키는 입력하지 마세요.</p><StoreButton type="submit" disabled={!transport||busy||!connectionsLoaded}>{busy?'요청 중…':'연결 확인 요청'}</StoreButton>{requestFeedback&&<p role="status">{requestFeedback.text}</p>}</form>}
    {message&&<p role="status">{message}</p>}<p><Link href="/store/ads/">광고계정 연결로 돌아가기</Link></p></StoreCard>;
  return <StoreCard aria-labelledby="ad-connection-panel-title">
    <h2 id="ad-connection-panel-title">네이버 광고계정 연결</h2><p>광고 성과 조회를 위해 광고계정을 연결해 주세요.</p>
    <details className="ad-connection-compact"><summary><span><strong>광고계정 연결 확인</strong><small>{summary}</small></span><span>상태 확인</span></summary>
      {checking?<p>로그인 상태를 확인하고 있어요.</p>:!signedIn?<p><Link className="store-text-link" href="/store/login/" onClick={saveMemberReturn}>로그인 후 연결하기</Link></p>:<>{active.length?<ul>{active.map(c=><li key={c.requestId}><span>계정 <strong>{c.adAccountId}</strong> · {statusLabels[c.status]||'확인 필요'}</span><button type="button" className="store-text-link" disabled={busy} onClick={()=>void disconnect(c)}>연결 해제</button></li>)}</ul>:<p>연결된 광고계정이 없습니다.</p>}{transport&&<StoreButton type="button" disabled={busy} onClick={()=>{setRefreshKey(v=>v+1);onRefresh?.();}}>상태 새로고침</StoreButton>}</>}
    </details>
    <section className="ad-invitation-options" aria-labelledby="ad-invitation-title"><h3 id="ad-invitation-title">광고주 계정 초대</h3>
      <p>네이버애즈에서 직접 키츠노드를 초대해 주세요.</p>
      <ol className="ad-invitation-steps">
        <li><a className="store-text-link" href="https://ads.naver.com/" target="_blank" rel="noopener noreferrer">네이버애즈 열기 (새 창)</a>를 누르고, 광고계정을 관리하는 네이버 아이디로 로그인합니다.</li>
        <li>오른쪽 위의 네이버 ID를 눌러 <strong>광고 계정 관리</strong>로 이동한 뒤, 연결할 광고계정을 선택합니다.</li>
        <li>선택한 계정에서 <strong>설정 → 권한 관리 → 회원 관리</strong>로 이동합니다.</li>
        <li><strong>권한 받은 회원</strong> 화면에서 <strong>회원 초대</strong>를 누르고, 네이버의 회원 초대 정책을 확인한 뒤 동의합니다.</li>
        <li>초대할 회원 ID에 <strong>kitsnode</strong>를 입력하고 <strong>가입 여부 조회</strong>를 누릅니다.</li>
        <li>필요에 따라 <strong>운영 조회</strong> 또는 <strong>운영 관리</strong>를 직접 선택하고 초대를 완료합니다. <strong>초대 중인 회원</strong>에서 발송 여부를 확인해 주세요.</li>
      </ol>
      <p>운영 조회는 광고 성과 확인과 진단에 사용합니다. 운영 관리는 광고 관리, 회원 관리, 충전·환불 요청 등 더 넓은 권한을 포함합니다. 상담 후 자동 입찰은 준비 중이며 권한 선택만으로 실행되지 않습니다.</p>
      <p>자동 초대 기능은 현재 운영 조회 요청만 지원합니다. 운영 관리 초대는 네이버 광고주센터에서 직접 진행해 주세요.</p>
      {active.map(c=><p key={c.requestId}><a className="store-text-link" href={`https://ads.naver.com/manage/ad-accounts/${c.adAccountId}/settings/authorities/members/invited`} target="_blank" rel="noopener noreferrer">등록된 계정 {c.adAccountId} 회원 관리 바로가기 (새 창)</a></p>)}
      <ManualInviteRequest userId={currentUser} refreshKey={refreshKey} onRefresh={onRefresh} onStatusChange={onManualStatusChange}/>
      <p className="ad-invitation-footer">초대 발송 후 키츠노드에서 초대를 확인하고 수락해야 광고계정 연결이 완료됩니다. 연결 완료 후 광고 데이터를 조회할 수 있습니다.</p></section>
    {message&&<p role="status" aria-live="polite">{message}</p>}<AdPolicyDialog document={policyDocument} onClose={()=>setPolicyDocument(null)}/>
  </StoreCard>;
}
