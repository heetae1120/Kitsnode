import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemberPrivacyNoticeCandidate} from '../../src/components/store/member-privacy-notice-candidate';
const calls:unknown[]=[];Object.assign(window,{privacyCalls:calls});
const client={async rpc(name:string,args?:Record<string,unknown>){calls.push({name,args});if(name==='kitsnode_privacy_notice_followup_pending_candidate')return {data:true,error:null};if(name==='kitsnode_acknowledge_privacy_notice_candidate'&&args?.p_expected_user==='member'&&args?.p_acknowledged===true)return {data:'acknowledged',error:null};return {data:null,error:true}}};
createRoot(document.getElementById('root')!).render(<MemberPrivacyNoticeCandidate client={client} userId="member"/>);
