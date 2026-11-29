import {createNaverAdReader} from './naver-ad-read.mjs';
import {createNaverIndividualBidAdapter} from './naver-individual-bid-adapter.mjs';
import {runHourlyProductBid} from './hourly-product-bid.mjs';
import {createHourlyBidFileJournal} from './hourly-bid-file-journal.mjs';
import {createHourlyBidLoop} from './hourly-bid-loop.mjs';

function one(result,key,id){
 const matches=result?.ok&&result.data.filter(row=>row?.[key]===id);
 return matches?.length===1?matches[0]:null;
}

// Dependency wiring for a single approved product; no route, credentials discovery,
// process, or automatic start. Consumer must supply fresh server authorization.
export function createNaverHourlyProductBid({
 policy,credentials,journalDirectory,authorize,clock=Date.now,fetcher,enableApply=false,exclusiveControl=false,
}={}){
 if(typeof authorize!=='function'||typeof clock!=='function'||!policy||!credentials||
  credentials.customerId!==policy.accountId||enableApply===true&&exclusiveControl!==true)throw TypeError('invalid_configuration');
 const lockedPolicy=structuredClone(policy);
 const config={...credentials,fetcher,now:clock};
 const reader=createNaverAdReader(config);
 const writeAdapter=createNaverIndividualBidAdapter({...config,writeEnabled:enableApply===true});
 const journal=createHourlyBidFileJournal(journalDirectory);
 const readState=async({accountId,campaignId,groupId,productId})=>{
  // Timestamp from the start of the reads, not the last response, bounds the
  // staleness of every observation used in the preflight.
  const observedAt=clock();
  const [c,g,p]=await Promise.all([reader.campaigns(),reader.adgroups(campaignId),reader.shoppingAds(groupId)]);
  const campaign=one(c,'nccCampaignId',campaignId),group=one(g,'nccAdgroupId',groupId),product=one(p,'nccAdId',productId);
  if(!campaign||!group||!product||![campaign,group,product].every(x=>String(x.customerId)===accountId)||
   campaign.campaignTp!=='SHOPPING'||group.adgroupType!=='SHOPPING'||product.type!=='SHOPPING_PRODUCT_AD'||
   group.nccCampaignId!==campaignId||product.nccAdgroupId!==groupId)return null;
  const status=row=>row.userLock===false?row.status:null;
  return {accountId,campaignId,groupId,productId,observedAt,
   campaignStatus:status(campaign),groupStatus:status(group),productStatus:status(product),
   currentBid:product.adAttr?.bidAmt,useGroupBid:product.adAttr?.useGroupBidAmt,
   providerAutobid:group.autobidStrategy?.isAutobidActive,
   dailyBudget:group.useDailyBudget===true?group.dailyBudget:null,
  };
 };
 const mode=enableApply===true?'apply':'shadow';
 return ()=>runHourlyProductBid({policy:lockedPolicy,clock,authorize,exclusiveControl,mode,writeAdapter,journal,readState});
}


// The worker factory is inert. Both operator stop() and external revocation
// are checked by the pre-PUT hook even if a timer wake was already in flight.
export function createNaverHourlyProductBidWorker(options={},loopOptions={}){
 const {authorize,clock=Date.now}=options;
 if(typeof authorize!=='function')throw TypeError('authorization_required');
 const run=createNaverHourlyProductBid({...options,
  authorize:async context=>loop.isActive()&&await authorize(context)===true&&loop.isActive(),
 });
 const loop=createHourlyBidLoop({...loopOptions,clock,run});
 return loop;
}
