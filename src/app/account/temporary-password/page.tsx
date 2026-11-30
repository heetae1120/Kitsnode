"use client";

import {useEffect, useState, type FormEvent} from "react";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const endpoint = process.env.NEXT_PUBLIC_KITSNODE_RESET_ENDPOINT?.replace(/\/$/,"");
const errorText = "처리하지 못했어요. 입력 내용과 임시 비밀번호의 만료 시간을 확인해 주세요.";

export default function TemporaryPasswordPage(){
  const [email,setEmail]=useState("");
  const [ticket,setTicket]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [topLevel,setTopLevel]=useState(false);
  useEffect(()=>setTopLevel(window.top===window.self),[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!topLevel||!endpoint?.startsWith("https://")||busy||done)return;
    const form=event.currentTarget;
    const fields=new FormData(form);
    const value=String(fields.get(ticket?"password":"code")??"");
    if(ticket&&value!==fields.get("confirmation")){
      setNotice("새 비밀번호와 비밀번호 확인이 일치하지 않아요.");
      return;
    }
    form.reset();
    setBusy(true);setNotice("");
    try{
      const response=await fetch(`${endpoint}/${ticket?"finish":"exchange"}`,{
        method:"POST", credentials:"omit", cache:"no-store", redirect:"error",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(ticket?{email,ticket,password:value}:{email,code:value.trim()})
      });
      const result=await response.json();
      if(!response.ok){
        setNotice(response.status===429?"요청이 너무 많아요. 잠시 후 다시 시도해 주세요.":errorText);
        return;
      }
      if(ticket&&result.status==="changed"){setTicket("");setEmail("");setDone(true);}
      else if(!ticket&&result.status==="password_change_only"&&/^[0-9a-f]{32}$/.test(result.ticket))
        setTicket(result.ticket);
      else setNotice(errorText);
    }catch{setNotice("서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");}
    finally{setBusy(false);}
  }
  return (
    <main style={{maxWidth:440,margin:"4rem auto",padding:"0 1.25rem"}}>
      <h1>임시 비밀번호로 재설정</h1>
      {done?<><p role="status">새 비밀번호를 저장했어요. 키츠노드에서 다시 로그인해 주세요.</p><a href={`${basePath}/`}>키츠노드로 돌아가기</a></>
      :!topLevel||!endpoint?.startsWith("https://")?<p>현재는 임시 비밀번호 재설정을 사용할 수 없어요.</p>
      :<form key={ticket?"finish":"exchange"} onSubmit={submit} style={{display:"grid",gap:"1rem"}}>
        <p>{ticket?"새 비밀번호를 정해 주세요. 재설정 화면에서는 일반 로그인이 되지 않아요.":"가입 이메일과 받은 임시 비밀번호를 입력해 주세요."}</p>
        {!ticket?<><label>가입 이메일 <input type="email" autoComplete="email" maxLength={254} required value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label>임시 비밀번호 <input name="code" type="password" autoComplete="one-time-code" maxLength={32} required/></label></>
        :<><label>새 비밀번호 <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} required/></label>
        <label>새 비밀번호 확인 <input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={72} required/></label></>}
        <div role="status" aria-live="polite">{notice}</div>
        <button disabled={busy}>{busy?"처리 중…":ticket?"새 비밀번호 저장":"임시 비밀번호 확인"}</button>
        {ticket&&<button type="button" disabled={busy} onClick={()=>{setTicket("");setNotice("");}}>처음부터 다시 입력</button>}
      </form>}
    </main>
  );
}
