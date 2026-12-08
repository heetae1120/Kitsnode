import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemberNaverRefresh} from '../../src/components/store/member-naver-refresh';
const client={from:()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:{name:'Old name',phone:'01011112222',company:'Existing company'},error:null}}}),async rpc(name:string,p:Record<string,unknown>){return {data:name==='kitsnode_update_member_profile'&&p.p_name==='New name'&&p.p_phone==='01011112222'&&p.p_company==='Existing company'?'updated':'bad',error:null}}};
createRoot(document.getElementById('root')!).render(<MemberNaverRefresh client={client} userId="00000000-0000-4000-8000-000000000001" profile={{name:'New name',phone:'',email:'test@example.test'}} onSaved={()=>{}} onClose={()=>{}}/>);
