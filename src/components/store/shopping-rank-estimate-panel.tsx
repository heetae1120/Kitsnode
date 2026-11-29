'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {memberBrowserClient} from '@/lib/member-browser-client';
import {createShoppingPreviewClient,type ShoppingItem,type RankEstimate} from '@/lib/shopping-preview-client.mjs';
import {AdPerformanceSelect} from './ad-performance-select';
import {StoreBadge,StoreButton,StoreCard,StoreHeading} from './store-ui';

const client=createShoppingPreviewClient({enabled:process.env.NEXT_PUBLIC_SHOPPING_PREVIEW_ENABLED==='true'});
export const pcPositionOptions=Array.from({length:3},(_,i)=>({value:String(i+1),label:`${i+1}위`}));
export const mobilePositionOptions=Array.from({length:4},(_,i)=>({value:String(i+1),label:`${i+1}위`}));
const money=(value:number)=>`${value.toLocaleString('ko-KR')}원`;
export function RankEstimateResult({estimate}:{estimate:RankEstimate}){
 const available=estimate.status==='comparison_available'&&estimate.pc&&estimate.mobile;
 return <section className="ad-performance-result" aria-live="polite"><h3>조회 결과</h3>{available?<>
  <p>선택하신 광고 소재를 기준으로 네이버가 제공한 순위별 추정값입니다. 특정 검색어의 입찰가가 아닙니다.</p>
  <dl className="ad-performance-metrics"><div><dt>PC {estimate.pc!.position}위 예상</dt><dd>{money(estimate.pc!.bid)}</dd></div><div><dt>모바일 {estimate.mobile!.position}위 예상</dt><dd>{money(estimate.mobile!.bid)}</dd></div></dl>
  {(estimate.pc!.bid===50||estimate.mobile!.bid===50)&&<p>50원은 네이버에서 반환한 값입니다. 특정 검색어의 경쟁가로 해석하거나 입찰 결정에 단독으로 사용하지 마세요.</p>}
  <p>예상 금액은 실제 노출 순위를 보장하지 않습니다. 하나의 입찰가로 두 목표를 동시에 달성할 수 있는지도 확인되지 않았습니다.</p>
 </>:<p>예상 입찰가를 확인하지 못했습니다. 네이버의 조회 결과와 상품 연결 상태를 확인한 뒤 다시 시도해 주세요.</p>}</section>;
}
export function shoppingItemOptions(items:ShoppingItem[]){
 const counts=new Map<string,number>();
 for(const item of items){const name=item.name?.trim();if(name)counts.set(name,(counts.get(name)??0)+1)}
 return items.map(item=>{const name=item.name?.trim();return {value:item.id,label:name?((counts.get(name)??0)>1?`${name} · ${item.id}`:name):item.id}});
}

export function ShoppingRankEstimatePanel(){
 const [user,setUser]=useState<string|null>(null),[checking,setChecking]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [connections,setConnections]=useState<ShoppingItem[]>([]),[campaigns,setCampaigns]=useState<ShoppingItem[]>([]),[groups,setGroups]=useState<ShoppingItem[]>([]),[products,setProducts]=useState<ShoppingItem[]>([]);
 const [connection,setConnection]=useState(''),[campaign,setCampaign]=useState(''),[group,setGroup]=useState(''),[product,setProduct]=useState('');
 const [pc,setPc]=useState('1'),[mobile,setMobile]=useState('1'),[estimate,setEstimate]=useState<RankEstimate|null>(null);
 const [loaded,setLoaded]=useState<'connections'|'campaigns'|'groups'|'products'|null>(null);
 const current=useRef<string|null>(null),active=useRef<AbortController|null>(null),auth=useRef<ReturnType<typeof memberBrowserClient>>(null);
 const retry=useRef<(()=>void)|null>(null);
 useEffect(()=>{const c=memberBrowserClient();auth.current=c;if(!c){setChecking(false);return;}let mounted=true,version=0;
  const apply=(id:string|null)=>{version++;if(current.current!==id){active.current?.abort();active.current=null;current.current=id;retry.current=null;setLoaded(null);setConnections([]);setCampaigns([]);setGroups([]);setProducts([]);setConnection('');setCampaign('');setGroup('');setProduct('');setEstimate(null);setMessage('');setBusy(false);}setUser(id);setChecking(false);};
  const {data:{subscription}}=c.auth.onAuthStateChange((_event,session)=>{if(mounted)apply(session?.user?.id??null)});const initial=version;
  void c.auth.getSession().then(({data})=>{if(mounted&&initial===version)apply(data.session?.user?.id??null)}).catch(()=>{if(mounted)setChecking(false)});
  return()=>{mounted=false;subscription.unsubscribe();active.current?.abort();current.current=null;auth.current=null};
 },[]);
 async function run<T>(work:(token:string,signal:AbortSignal)=>Promise<T>,apply:(result:T)=>void){
  const owner=current.current;if(!owner||!client)return;retry.current=()=>void run(work,apply);const controller=new AbortController();active.current?.abort();active.current=controller;setBusy(true);setMessage('');
  try{const session=await auth.current?.auth.getSession(),token=session?.data.session?.access_token;if(!token||session?.data.session?.user.id!==owner||current.current!==owner||controller.signal.aborted)throw Error('session_changed');const result=await work(token,controller.signal);if(!controller.signal.aborted&&current.current===owner)apply(result)}
  catch{if(!controller.signal.aborted&&current.current===owner)setMessage('조회하지 못했습니다. 로그인과 광고 연결 상태를 확인하고 잠시 후 다시 시도해 주세요.')}
  finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 useEffect(()=>{if(!user||!client)return;setLoaded(null);void run((t,s)=>client.catalog(t,{action:'connections'},s),items=>{setConnections(items);setLoaded('connections')});return()=>active.current?.abort()},[user]);
 function clearRequest(){active.current?.abort();retry.current=null;setMessage('');setLoaded(null)}
 function chooseConnection(id:string){clearRequest();setConnection(id);setCampaign('');setGroup('');setProduct('');setCampaigns([]);setGroups([]);setProducts([]);setEstimate(null);if(id&&client)void run((t,s)=>client.catalog(t,{action:'campaigns',connectionId:id},s),items=>{setCampaigns(items);setLoaded('campaigns')})}
 function chooseCampaign(id:string){clearRequest();setCampaign(id);setGroup('');setProduct('');setGroups([]);setProducts([]);setEstimate(null);if(id&&client)void run((t,s)=>client.catalog(t,{action:'groups',connectionId:connection,campaignId:id},s),items=>{setGroups(items);setLoaded('groups')})}
 function chooseGroup(id:string){clearRequest();setGroup(id);setProduct('');setProducts([]);setEstimate(null);if(id&&client)void run((t,s)=>client.catalog(t,{action:'products',connectionId:connection,campaignId:campaign,groupId:id},s),items=>{setProducts(items);setLoaded('products')})}
 function submit(event:FormEvent){event.preventDefault();if(!client||!product||busy)return;setEstimate(null);void run((t,s)=>client.rankEstimate(t,{connectionId:connection,kind:'product',campaignId:campaign,groupId:group,targetId:product,pcPosition:Number(pc),mobilePosition:Number(mobile),maxBid:100000},s),setEstimate)}
 return <><StoreHeading title="목표 순위 예상 입찰가" description="쇼핑 상품의 기기별 예상 입찰가를 확인합니다."/><StoreCard className="ad-performance rank-estimate" aria-labelledby="rank-estimate-heading">
  <div className="ad-performance-heading"><div><StoreBadge tone="primary">조회 전용</StoreBadge><h2 id="rank-estimate-heading">쇼핑 상품 예상 입찰가</h2><p>연결한 광고 계정과 상품을 선택해 PC와 모바일의 목표 순위별 예상 금액을 확인하세요.</p></div></div>
  {!client?<p role="status">예상 입찰가 조회를 준비하고 있습니다.</p>:checking?<p role="status">로그인 상태를 확인하고 있습니다.</p>:!user?<p><Link className="store-text-link" href="/store/login/">로그인 후 이용하기</Link></p>:<form onSubmit={submit} className="ad-performance-fields">
   <fieldset className="ad-performance-section"><legend>광고 선택</legend><div className="ad-performance-grid">
    <div className="ad-performance-field"><label htmlFor="rank-connection">광고 계정</label><AdPerformanceSelect id="rank-connection" value={connection} disabled={busy} options={[{value:'',label:'계정을 선택하세요'},...connections.map(x=>({value:x.id,label:`광고 계정 ${x.accountId}`}))]} onChange={chooseConnection}/></div>
    <div className="ad-performance-field"><label htmlFor="rank-campaign">쇼핑검색 캠페인</label><AdPerformanceSelect id="rank-campaign" value={campaign} disabled={busy||!connection} options={[{value:'',label:'캠페인을 선택하세요'},...shoppingItemOptions(campaigns)]} onChange={chooseCampaign}/></div>
    <div className="ad-performance-field"><label htmlFor="rank-group">광고그룹</label><AdPerformanceSelect id="rank-group" value={group} disabled={busy||!campaign} options={[{value:'',label:'광고그룹을 선택하세요'},...shoppingItemOptions(groups)]} onChange={chooseGroup}/></div>
    <div className="ad-performance-field"><label htmlFor="rank-product">상품 소재</label><AdPerformanceSelect id="rank-product" value={product} disabled={busy||!group} options={[{value:'',label:'상품을 선택하세요'},...shoppingItemOptions(products)]} onChange={value=>{setProduct(value);setEstimate(null);setMessage('');retry.current=null}}/></div>
   </div>{!busy&&loaded==='connections'&&connections.length===0&&<p>연결된 광고 계정이 없습니다. <Link className="store-text-link" href="/store/ads/connect/">광고 계정 연결 안내</Link></p>}{!busy&&loaded==='campaigns'&&campaigns.length===0&&<p>조회된 쇼핑검색 캠페인이 없습니다.</p>}{!busy&&loaded==='groups'&&groups.length===0&&<p>조회된 광고그룹이 없습니다.</p>}{!busy&&loaded==='products'&&products.length===0&&<p>조회된 상품 소재가 없습니다.</p>}</fieldset>
   <fieldset className="ad-performance-section"><legend>목표 순위</legend><p>기기별로 확인할 순위를 선택하세요.</p><div className="ad-performance-grid">
    <div className="ad-performance-field"><label htmlFor="rank-pc-position">PC</label><AdPerformanceSelect id="rank-pc-position" value={pc} disabled={busy} options={pcPositionOptions} onChange={value=>{setPc(value);setEstimate(null);setMessage('');retry.current=null}}/></div>
    <div className="ad-performance-field"><label htmlFor="rank-mobile-position">모바일</label><AdPerformanceSelect id="rank-mobile-position" value={mobile} disabled={busy} options={mobilePositionOptions} onChange={value=>{setMobile(value);setEstimate(null);setMessage('');retry.current=null}}/></div>
   </div></fieldset>
   <div className="ad-performance-actions"><StoreButton type="submit" disabled={busy||!product}>{busy?'조회 중…':'예상 입찰가 조회'}</StoreButton><p>조회만 진행하며 광고 입찰가를 변경하지 않습니다.</p></div>
  </form>}
  {busy&&<p role="status">광고 정보를 확인하고 있습니다.</p>}{message&&<div role="alert"><p>{message}</p><StoreButton disabled={busy} onClick={()=>retry.current?.()}>다시 조회</StoreButton></div>}
  {estimate&&<RankEstimateResult estimate={estimate}/>}
 </StoreCard><Link className="store-text-link" href="/store/ads/">광고 성과 분석으로 돌아가기</Link></>;
}
