import {RetiredTool} from '@/components/retired-tool';
import {UnikimRankDiagnostic} from '@/components/store/unikim-rank-diagnostic';
export const metadata={title:'유니킴 순위 추정 시험 | KITSNODE',robots:{index:false,follow:false}};
export default function Page(){return process.env.NEXT_PUBLIC_UNIKIM_RANK_TRIAL_ENABLED==='true'?<UnikimRankDiagnostic/>:<RetiredTool/>;}
