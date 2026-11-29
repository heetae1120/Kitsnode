import {RetiredTool} from '@/components/retired-tool';
import {Qp1000cOwnerApprovalCandidate} from '@/components/store/qp1000c-owner-approval-candidate';
export const metadata={title:'KITSNODE',robots:{index:false,follow:false}};
// Candidate remains off until separately reviewed. The server independently
// validates identity, active session, account ownership and test scope.
export default function Qp1000cApprovalPage(){return process.env.NEXT_PUBLIC_QP1000C_OWNER_APPROVAL_ENABLED==='true'?<Qp1000cOwnerApprovalCandidate/>:<RetiredTool/>}
