import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemberEmailProfile} from '../../src/components/store/member-email-profile';
const client={from:()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:null,error:null}}}),async rpc(name:string,params:Record<string,unknown>){if(name!=='kitsnode_complete_naver_profile'||params.p_contact_email!=='user@example.test'||params.p_collection_consent!==true)return {data:'invalid_input',error:null};return {data:'created',error:null}}};
createRoot(document.getElementById('root')!).render(<MemberEmailProfile naver client={client} userId="00000000-0000-4000-8000-000000000001"/>);
