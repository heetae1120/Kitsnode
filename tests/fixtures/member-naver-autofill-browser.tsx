import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemberNaverProfile} from '../../src/components/store/member-naver-profile';
const partial=location.search.includes('partial'), decline=location.search.includes('decline');
const client={from:()=>({select(){return this},eq(){return this},async maybeSingle(){return {data:null,error:null}}}),async rpc(name:string,p:Record<string,unknown>){if(decline)return {data:name==='kitsnode_complete_naver_profile_v3'&&p.p_name===''&&p.p_phone===''&&p.p_contact_email===''&&p.p_collection_consent===false&&p.p_age_confirmed===true?'created':'invalid_input',error:null};return {data:name==='kitsnode_complete_naver_profile_v3'&&p.p_name==='Synthetic'&&p.p_phone===(partial?'':'01012345678')&&p.p_contact_email==='test@example.test'&&p.p_collection_consent===true&&p.p_age_confirmed===true?'created':'invalid_input',error:null}}};
function App(){const [done,setDone]=useState(false);return done?<p>저장 완료</p>:<MemberNaverProfile client={client} userId="00000000-0000-4000-8000-000000000001" providerProfile={{name:'Synthetic',phone:partial?'':'01012345678',email:'test@example.test'}} onComplete={()=>setDone(true)}/>};
createRoot(document.getElementById('root')!).render(<App/>);
