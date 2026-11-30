'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createShoppingPreviewClient,type ShoppingItem} from '@/lib/shopping-preview-client.mjs';
import {readWeightDiagnostic,type WeightDiagnostic} from '@/lib/weight-diagnostic-client.mjs';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from '@/components/store/store-ui';

// Presentation flag only; server authorization and ownership are independent.
const enabled=process.env.NEXT_PUBLIC_WEIGHT_DIAGNOSTIC_ENABLED==='true';
const catalog=createShoppingPreviewClient({enabled:true});
export default function WeightDiagnosticPage(){
 const [user,setUser]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('로그인 상태를 확인하고 있습니다.');
 const [connections,setConnections]=useState<ShoppingItem[]>([]),[campaigns,setCampaigns]=useState<ShoppingItem[]>([]),[groups,setGroups]=useState<ShoppingItem[]>([]),[products,setProducts]=useState<ShoppingItem[]>([]);
 const [connection,setConnection]=useState(''),[campaign,setCampaign]=useState(''),[group,setGroup]=useState(''),[product,setProduct]=useState(''),[target,setTarget]=useState<'qp1000c'|'qp2000c'>('qp1000c'),[result,setResult]=useState<WeightDiagnostic|null>(null);
 const owner=useRef<string|null>(null),active=useRef<AbortController|null>(null);
 useEffect(()=>{if(!enabled)return;const auth=memberBrowserClient();if(!auth){setMessage('로그인 상태를 확인할 수 없습니다.');return}let mounted=true,version=0;
  const apply=(id:string|null)=>{if(owner.current!==id){active.current?.abort();active.current=null;owner.current=id;setConnections([]);setCampaigns([]);setGroups([]);setProducts([]);setConnection('');setCampaign('');setGroup('');setProduct('');setResult(null);setBusy(false)}if(mounted){setUser(id);setMessage(id?'광고 계정을 선택해 주세요.':'키츠노드 회원으로 로그인해 주세요.')}};
  const {data:{subscription}}=auth.auth.onAuthStateChange((_event,session)=>{version++;apply(session?.user?.id??null)});const initial=version;
  void auth.auth.getSession().then(({data})=>{if(mounted&&initial===version)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setMessage('로그인 상태를 확인하지 못했습니다.')});
  return()=>{mounted=false;owner.current=null;active.current?.abort();subscription.unsubscribe()};
 },[]);
 async function run<T>(work:(token:string,signal:AbortSignal)=>Promise<T>,done:(value:T)=>void){const id=owner.current,auth=memberBrowserClient();if(!id||!auth)return;const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setMessage('조회하고 있습니다.');
  try{const {data}=await auth.auth.getSession();if(!data.session?.access_token||data.session.user.id!==id||owner.current!==id)throw Error('session_changed');const value=await work(data.session.access_token,controller.signal);if(!controller.signal.aborted&&owner.current===id){done(value);setMessage('조회가 완료되었습니다.')}}catch{if(!controller.signal.aborted&&owner.current===id)setMessage('조회할 수 없습니다. 로그인과 광고 연결을 확인해 주세요.')}finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 useEffect(()=>{if(user&&catalog)void run((t,s)=>catalog.catalog(t,{action:'connections'},s),setConnections)},[user]);
 function selectConnection(id:string){setConnection(id);setCampaign('');setGroup('');setProduct('');setCampaigns([]);setGroups([]);setProducts([]);setResult(null);if(id&&catalog)void run((t,s)=>catalog.catalog(t,{action:'campaigns',connectionId:id},s),setCampaigns)}
 function selectCampaign(id:string){setCampaign(id);setGroup('');setProduct('');setGroups([]);setProducts([]);setResult(null);if(id&&catalog)void run((t,s)=>catalog.catalog(t,{action:'groups',connectionId:connection,campaignId:id},s),setGroups)}
 function selectGroup(id:string){setGroup(id);setProduct('');setProducts([]);setResult(null);if(id&&catalog)void run((t,s)=>catalog.catalog(t,{action:'products',connectionId:connection,campaignId:campaign,groupId:id},s),setProducts)}
 if(!enabled)return <><StoreHeading title="광고 설정 확인" description="조회 도구 준비 중"/><StoreCard><p>조회 도구를 준비하고 있습니다.</p></StoreCard></>;
 const productOptions=products.filter(x=>x.name?.toUpperCase().includes(target.toUpperCase()));
 const percent=(n:number|null)=>n===null?'확인 불가':`${n}%`,flag=(b:boolean|null)=>b===null?'확인 불가':b?'사용':'사용 안 함';
 return <><StoreHeading title="광고 설정 확인" description="유니킴 상품의 가중치를 확인합니다."/><StoreCard>
  <StoreBadge tone="warning">읽기 전용</StoreBadge><p>선택한 상품의 광고그룹 설정을 조회합니다. 광고와 입찰가는 변경하지 않습니다.</p>
  {!user&&<p><Link href="/store/login/">키츠노드 로그인</Link> 후 이용할 수 있습니다.</p>}
  <label htmlFor="weight-connection">광고 계정</label><select id="weight-connection" value={connection} disabled={!user||busy} onChange={e=>selectConnection(e.target.value)}><option value="">계정 선택</option>{connections.map(x=><option key={x.id} value={x.id}>{x.name||'광고 계정'}</option>)}</select>
  <label htmlFor="weight-campaign">캠페인</label><select id="weight-campaign" value={campaign} disabled={!connection||busy} onChange={e=>selectCampaign(e.target.value)}><option value="">캠페인 선택</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.name||'이름 없는 캠페인'}</option>)}</select>
  <label htmlFor="weight-group">광고그룹</label><select id="weight-group" value={group} disabled={!campaign||busy} onChange={e=>selectGroup(e.target.value)}><option value="">광고그룹 선택</option>{groups.filter(x=>x.name==='test_01').map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
  <label htmlFor="weight-target">상품 모델</label><select id="weight-target" value={target} disabled={busy} onChange={e=>{setTarget(e.target.value as 'qp1000c'|'qp2000c');setProduct('');setResult(null)}}><option value="qp1000c">QP1000C</option><option value="qp2000c">QP2000C</option></select>
  <label htmlFor="weight-product">상품 소재</label><select id="weight-product" value={product} disabled={!group||busy} onChange={e=>{setProduct(e.target.value);setResult(null)}}><option value="">상품 선택</option>{productOptions.map(x=><option key={x.id} value={x.id}>{x.name||'상품명 확인 불가'}</option>)}</select>
  <StoreButton disabled={!user||!product||busy} onClick={()=>{setResult(null);void run((token,signal)=>readWeightDiagnostic({token,signal,target,connectionId:connection,campaignId:campaign,groupId:group,productId:product}),setResult)}}>{busy?'조회 중':'가중치 조회'}</StoreButton>
  <p role="status">{message}</p>{result&&<section aria-label="조회 결과"><h2>조회 결과</h2><p>PC 가중치 {percent(result.pc)} · 모바일 가중치 {percent(result.mobile)}</p><p>네이버 자동입찰 {flag(result.nativeAutobidActive)}</p><p>콘텐츠 입찰가 {flag(result.contentBidAmountEnabled)} · 설정 금액 {result.contentBidAmount===null?'확인 불가':`${result.contentBidAmount.toLocaleString('ko-KR')}원`}</p><p>콘텐츠 입찰 가중치 {flag(result.contentBidWeightEnabled)} · 설정값 {percent(result.contentBidWeight)}</p>{result.criterionSummary&&<><h3>조회된 타겟 조건 요약</h3><p>총 {result.criterionSummary.count}개 · 활성 {result.criterionSummary.activeCount}개 · 활성 조건 중 최대 가중치 {percent(result.criterionSummary.activeMaxBidWeight)}</p><p>조건 유형별 건수: {Object.entries(result.criterionSummary.types).map(([type,count])=>`${type} ${count}개`).join(' · ')||'없음'}</p></>}<p>조회 시각 {new Date(result.observedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</p><p>타겟팅과 전체 매체 적용 여부는 확인되지 않았습니다. 이 결과만으로 최종 입찰가 상한이나 실제 자동입찰 실행 가능 여부를 확인할 수 없습니다.</p></section>}
 </StoreCard></>;
}
