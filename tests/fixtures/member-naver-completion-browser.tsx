import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemberNaverProfile} from '../../src/components/store/member-naver-profile';
const existing=location.search.includes('existing');let calls=0;
const client={from:()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:existing?{name:'Existing',phone:'01012345678',company:'Company',contact_email:null}:null,error:null}}}),async rpc(name:string,params:Record<string,unknown>){calls++;if(name!=='kitsnode_complete_naver_profile_v2'||params.p_username!==null||params.p_contact_email!=='user@example.test'||params.p_collection_consent!==true)return {data:'invalid_input',error:null};if(calls===1)return {data:null,error:'temporary'};return {data:existing?'updated':'created',error:null}}};
function App(){const [complete,setComplete]=useState(false);return complete?<p>저장 완료</p>:<MemberNaverProfile client={client} userId="00000000-0000-4000-8000-000000000001" onComplete={()=>setComplete(true)}/>};
createRoot(document.getElementById('root')!).render(<App/>);
