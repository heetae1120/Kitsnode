import test from 'node:test';
import assert from 'node:assert/strict';
import {createKeywordHandler} from '../keyword-api/src/handler.mjs';
import {adEconomics, analyzeOpportunity, initialScenario, model} from '../src/lib/starter-opportunity';
import {emptyMarket, fetchMarket, summarizeProducts, type Market} from '../src/lib/starter-market';
import {reviewedPrices,type AdObservation} from '../src/lib/starter-ad-prices';
import {completeReport} from '../src/lib/starter-document';
import {encodeDiagnoses,decodeDiagnoses} from '../src/lib/diagnosis-storage';
import {salesFundedMarketingPlan} from '../src/lib/marketing-plan';
import {diagnosisPdf} from '../src/lib/diagnosis-document';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const input={price:100000,cost:20000,feePercent:5,quantity:100,logistics:3000,packaging:1000,
  returns:250,returnRate:5,returnHandling:5000,available:10000000,fixed:50000,certification:25000};
const sample=['Test Brand','test-brand','ＴｅｓｔＢｒａｎｄ','Other','third',''].map((brand,i)=>({
  title:'가습기 '+i,productId:String(i),brand,category:'가전 > 가습기',price:98000,url:null,
}));
const exact=(n:number)=>({min:n,max:n});
const term='가습기';
const market:Market={...emptyMarket(term),demand:'found',shopping:'found',count:100000,
  sample:summarizeProducts(sample),volume:exact(90000),pc:exact(30000),mobile:exact(60000),
  related:[100,200,300].map(n=>({term:n+term,volume:exact(n),count:5000}))};
const observedAt='2026-12-12T06:00:00Z';
const record:AdObservation={keyword:term,targetProduct:term,placement:'naver-shopping-ad',device:'PC',observedAt,
  items:[90000,100000,110000,90000,900].map((price,i)=>({
    productId:i===3?'0':String(i),price,title:'상품'+i,ad:true,page:i<2?1:2,position:i+1,
    comparison:i===4?'렌탈':'동급',url:'https://example.org/product/'+i,brand:null,
  }))};
const observations=(data:AdObservation)=>reviewedPrices(term,term,[data],Date.parse(observedAt));
const ads=observations(record);
const analyze=(p=input,m=market)=>analyzeOpportunity(p,initialScenario,m,ads);

test('profit comparison includes original fees, returns and allocated fixed costs, independent of months',()=>{
  const plan=salesFundedMarketingPlan(input);
  const ad=adEconomics(input,{...initialScenario,units:2})!;
  assert.equal(ad.unit,plan.profitRoom/input.quantity);
  assert.equal(ad.unit,70000);
  assert.equal(ad.breakCpc,4200);
  assert.equal(ad.breakRate,1000/140000*100);
  assert.equal(ad.paidUnit,70000-1000/0.03/2);
  assert.equal(ad.available,7925000);
  assert.equal(adEconomics(input,{...initialScenario,rate:0}),null);
  assert.equal(adEconomics(input,{...initialScenario,mode:'budget',value:0})?.result.totalProfit,plan.profitRoom);
  assert.deepEqual(analyze(),analyze());
  assert.equal(analyze().total,100);
  assert.equal(analyze().verdict,'판매 검토 가능');
});
test('profit vetoes a high market score and risky ad assumptions are flagged',()=>{
  const loss=analyze({...input,cost:110000});
  assert.equal(loss.verdict,'수익 구조 개선 우선');
  assert.equal(loss.ad.breakRate,null);
  assert.equal(loss.scores.profit,0);
  const risky=analyze({...input,cost:70000});
  assert.ok(risky.ad.unit>0 && risky.ad.paidUnit<0);
  assert.equal(risky.verdict,'조건 개선 후 판매 검토');
  assert.equal(analyze({...input,available:1}).verdict,'조건 개선 후 판매 검토');
});
test('same large supply has different competition scores for high and low search demand',()=>{
  assert.equal(analyze().scores.competition,25);
  const low=analyze(input,{...market,volume:exact(10)});
  assert.equal(low.scores.competition,0);
  assert.equal(low.scores.demand,0);
  for (const count of [0,null]) {
    const partial=analyze(input,{...market,count});
    assert.equal(partial.density,null);
    assert.equal(partial.scores.competition,null);
    assert.equal(partial.total,null);
  }
  assert.equal(analyze(input,{...market,related:market.related.slice(0,2)}).scores.demand,null);
  assert.equal(analyze(input,{...market,volume:{min:0,max:250}}).scores.demand,null);
});
test('price evidence requires both pages, matching product, unique positions and real ad labels',()=>{
  assert.deepEqual(ads?.prices,{min:90000,max:110000,average:100000,median:100000,count:3});
  assert.equal(observations({...record,items:record.items.slice(0,2)}),null);
  assert.equal(observations({...record,items:[...record.items,record.items[0]]}),null);
  assert.equal(observations({...record,targetProduct:'다른 구성'}),null);
  assert.equal(observations({...record,placement:'powerlink'} as unknown as AdObservation),null);
  assert.equal(observations({...record,items:record.items.map(i=>({...i,url:'javascript:alert(1)'}))}),null);
  assert.equal(reviewedPrices(term,term,[record],Date.parse(observedAt)+32*86400000),null);
  const below=analyze({...input,price:80000});
  const above=analyze({...input,price:120000});
  assert.equal(below.scores.price,above.scores.price);
  assert.ok(below.scores.price!<20);
  assert.match(above.marketAction,/비싼/);
  const fallback=analyzeOpportunity(input,initialScenario,market,null);
  assert.equal(fallback.scores.price,null);
  assert.equal(fallback.total,null);
  assert.equal(fallback.possible,80);
  assert.equal(fallback.verdict,'시장 데이터 추가 확인 필요');
});
test('brands use unique products for coverage and actual repeated placements for concentration',()=>{
  const result=summarizeProducts([...sample,sample[0]]);
  assert.equal(result.observed,7);
  assert.equal(result.unique,6);
  assert.equal(result.brands,3);
  assert.equal(result.top[0].hits,4);
  assert.equal(result.concentration,4/6);
  assert.equal(result.missing,1);
  assert.equal(result.coverage,5/6);
  assert.equal(analyze().brand.verdict,'브랜드 집중 경쟁 시장');
  assert.deepEqual(analyze().brand.perBrand,exact(30000));
  const thin=analyze(input,{...market,sample:summarizeProducts(sample.slice(0,2))});
  assert.equal(thin.brand.verdict,'데이터 부족으로 판단 보류');
  const missing=analyze(input,{...market,sample:summarizeProducts(sample.map(row=>({...row,brand:''})))});
  assert.equal(missing.brand.perBrand,null);
  assert.equal(missing.brand.share,null);
});
test('extended shopping projection isolates its cache and never infers brands from mall names',async()=>{
  const handler=createKeywordHandler({fetcher:async()=>Response.json({total:9,items:[
    {title:'상품',brand:'<b>브랜드</b>',productId:'123',category1:'가전',category2:'가습기',mallName:'몰'},
    {title:'제목',mallName:'판매자'},
  ]})});
  const env={NAVER_OPENAPI_CLIENT_ID:'test',NAVER_OPENAPI_CLIENT_SECRET:'test'};
  const request=(suffix:string)=>handler(new Request('https://example.org/?mode=shopping&details=1&keywords=test'+suffix),env);
  const legacy=await (await request('')).json();
  assert.equal(legacy.products[0].items[0].brand,undefined);
  const extended=await (await request('&view=opportunity')).json();
  const [first,second]=extended.products[0].items;
  assert.equal(first.brand,'브랜드');
  assert.equal(first.category,'가전 > 가습기');
  assert.equal(first.productId,'123');
  assert.equal(second.brand,'');
});
test('network evidence is keyed by exact term and keeps bounded counts when shopping is unlinked',async t=>{
  const fetcher=t.mock.method(globalThis,'fetch',async(url:URL)=>{
    assert.deepEqual([...url.searchParams.keys()].filter(k=>!['mode','details','view','keywords'].includes(k)),[]);
    if (url.searchParams.has('mode')) return Response.json({code:'SHOPPING_NOT_CONFIGURED'},{status:503});
    return Response.json({source:'naver',queriedKeywords:[term],fetchedAt:observedAt,keywords:[
      {keyword:term,pcSearches:'<10',mobileSearches:15},{keyword:'미니가습기',pcSearches:700,mobileSearches:2000},
    ]});
  });
  const data=await fetchMarket(term,new AbortController().signal);
  assert.deepEqual(data.volume,{min:15,max:24});
  assert.equal(data.shopping,'unlinked');
  assert.equal(data.sample,null);
  fetcher.mock.mockImplementation(async()=>{throw Error('offline');});
  const failed=await fetchMarket(term,new AbortController().signal);
  assert.equal(failed.demand,'failed');
  const partial=analyzeOpportunity(input,initialScenario,failed,null);
  assert.equal(partial.possible,40);
  assert.equal(partial.total,null);
});
test('legacy and expanded reports round trip together, without inventing a duration, and render PDF',async()=>{
  const base={name:term,months:0,quantity:100,sales:10000000,costs:3000000,profit:7000000,
    margin:70000,marketing:7000000,breakEven:100,priority:'확인',action:'테스트',examples:false};
  const legacy=completeReport({...base,months:2},input,{},'other',[]);
  const snapshot=completeReport(base,input,{},'other',[],{opportunity:analyze()});
  const saved=await decodeDiagnoses(await encodeDiagnoses([snapshot,legacy,snapshot]));
  assert.equal(saved.length,3);
  assert.equal(saved[1].starter?.opportunity,undefined);
  assert.equal(saved[0].starter?.opportunity?.version,model.version);
  assert.deepEqual(saved[0].starter?.opportunity?.scores,analyze().scores);
  assert.match(saved[0].starter!.chapters[1].headline,/미설정/);
  assert.doesNotMatch(JSON.stringify(saved),/Infinity|NaN|0개월/);
  const font=gunzipSync(readFileSync('public/fonts/Pretendard-Regular.ttf.gz'));
  for(const item of saved.slice(0,2)){
    const pdf=await diagnosisPdf(item,font);
    assert.equal(pdf.type,'application/pdf');
    assert.ok(pdf.size>10000);
  }
});
