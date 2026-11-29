import {RetiredTool} from '@/components/retired-tool';
import {ShoppingMemoryShadowMemberCandidate} from '@/components/store/shopping-memory-shadow-member-candidate';

export const metadata={title:'유니킴 모의 입찰 시험 | KITSNODE',robots:{index:false,follow:false}};
export default function UnikimMemoryTrialPage(){
 return process.env.NEXT_PUBLIC_SHOPPING_MEMORY_SHADOW_PAGE_ENABLED==='true'?<ShoppingMemoryShadowMemberCandidate/>:<RetiredTool/>;
}
