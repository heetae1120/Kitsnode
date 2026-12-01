import {validProductDraft} from './autobid-product-draft-http.mjs';
import {calculateTimedBidProposal} from './autobid-core-decision.mjs';

/**
 * Read-only calculation over an already obtained product draft. A caller must
 * authorize the product/settings separately. This never starts execution,
 * reads provider data, checks spending, or authorizes a bid. Estimates and time
 * are injected only for isolated simulation; rank and source validity remain
 * unverified. dailyBudget is recorded as a reference and never acts as a cap.
 */
export function previewProductDraft({enabled=false,productId,settings,nowMs,currentBid,pcEstimate,mobileEstimate}={}){
 const base={mode:'calculation_only',execution:'disabled',budgetEnforced:false,rankGuaranteed:false};
 if(enabled!==true)return {...base,status:'blocked',reason:'disabled',proposedBid:null};
 if(!validProductDraft(settings))return {...base,status:'blocked',reason:'invalid_draft',proposedBid:null};
 const decision=calculateTimedBidProposal({enabled:true,running:true,rule:{productId,timezone:'Asia/Seoul',minBid:settings.minBid,maxBid:settings.maxBid,maxChange:settings.maxChange,windows:settings.windows},nowMs,currentBid,pcEstimate,mobileEstimate});
 return {...decision,...base,dailyBudgetReference:settings.dailyBudget};
}
