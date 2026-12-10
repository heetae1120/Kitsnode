'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {memberBrowserClient} from '@/lib/member-browser-client';
import './member-advertiser-profile.css';

type Permission = 'view' | 'manage';
type Profile = {advertiser_name:string; ad_account_id:string; desired_permission:Permission};

/** Member-supplied contact details, never proof of Naver account access. */
export function MemberAdvertiserProfile({userId}:{userId:string}) {
  const [profile,setProfile]=useState<Profile|null>(null);
  const [name,setName]=useState('');
  const [accountId,setAccountId]=useState('');
  const [permission,setPermission]=useState<Permission>('view');
  const [loading,setLoading]=useState(true);
  const [loadError,setLoadError]=useState(false);
  const [loadAttempt,setLoadAttempt]=useState(0);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const generation=useRef(0);
  const inFlight=useRef(false);

  useEffect(()=>{
    const ticket=++generation.current;
    setLoading(true);setLoadError(false);setProfile(null);setName('');setAccountId('');setPermission('view');setMessage('');
    const client=memberBrowserClient();
    if(!client){setLoading(false);setLoadError(true);setMessage('로그인 상태를 확인하지 못했습니다.');return;}
    void (async()=>{
      try {
        const session=await client.auth.getSession();
        if(session.error || session.data.session?.user.id!==userId)throw Error('session');
        const result=await client.from('kitsnode_advertiser_profiles').select('advertiser_name,ad_account_id,desired_permission').eq('user_id',userId).maybeSingle();
        if(result.error)throw result.error;
        if(ticket!==generation.current)return;
        const row=result.data;
        if(row && typeof row.advertiser_name==='string' && typeof row.ad_account_id==='string' && (row.desired_permission==='view'||row.desired_permission==='manage')){
          setProfile(row);setName(row.advertiser_name);setAccountId(row.ad_account_id);setPermission(row.desired_permission);
        }
      } catch {if(ticket===generation.current){setLoadError(true);setMessage('광고주 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');}}
      finally {if(ticket===generation.current)setLoading(false);}
    })();
    return ()=>{generation.current++;};
  },[userId,loadAttempt]);

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(inFlight.current||loading||loadError)return;
    const cleanName=name.trim(), cleanId=accountId.trim();
    if(!cleanName||cleanName.length>100||! /^[1-9]\d{0,15}$/.test(cleanId)){setMessage('광고주명과 숫자로 된 광고 계정 ID를 확인해 주세요.');return;}
    const client=memberBrowserClient(), ticket=generation.current;
    if(!client){setMessage('로그인 상태를 확인하지 못했습니다.');return;}
    inFlight.current=true;setBusy(true);setMessage('');
    try {
      const session=await client.auth.getSession();
      if(session.error||session.data.session?.user.id!==userId||generation.current!==ticket)throw Error('session');
      const row={user_id:userId,advertiser_name:cleanName,ad_account_id:cleanId,desired_permission:permission};
      const result=await client.from('kitsnode_advertiser_profiles').upsert(row,{onConflict:'user_id'});
      if(result.error)throw result.error;
      if(generation.current!==ticket)return;
      setProfile({advertiser_name:cleanName,ad_account_id:cleanId,desired_permission:permission});
      setMessage('광고주 정보를 저장했습니다. 네이버 권한은 별도로 확인해 주세요.');
    } catch {if(generation.current===ticket)setMessage('저장하지 못했습니다. 로그인 상태를 확인한 후 다시 시도해 주세요.');}
    finally {inFlight.current=false;if(generation.current===ticket)setBusy(false);}
  }

  return <details className="member-advertiser" aria-label="광고주 계정">
    <summary><span>광고주 계정</span><small>{profile ? `${profile.advertiser_name} · ${profile.ad_account_id}` : loading ? '확인 중' : loadError ? '불러오기 실패' : '미등록'}</small></summary>
    <div className="member-advertiser__content">
      <h3>광고주 계정</h3><p>키츠노드가 광고 데이터를 분석해 진단서를 전달할 수 있도록 계정 정보를 등록하고 네이버에서 직접 초대해 주세요.</p>
      <fieldset><legend>선택할 권한</legend>
        <label><input type="radio" name="advertiser-permission" checked={permission==='view'} onChange={()=>setPermission('view')} disabled={loading||busy||loadError}/> <strong>운영 조회</strong><span>광고와 성과를 확인해 진단서를 전달합니다.</span></label>
        <label><input type="radio" name="advertiser-permission" checked={permission==='manage'} onChange={()=>setPermission('manage')} disabled={loading||busy||loadError}/> <strong>운영 관리</strong><span>진단서 전달과 상담 후 자동 입찰을 위한 선택입니다. 자동 입찰 기능은 준비 중입니다.</span></label>
      </fieldset>
      <p>운영 관리는 광고 운영뿐 아니라 회원 관리와 충전·환불 요청 등 더 넓은 권한을 포함합니다. 선택한 권한은 실제 네이버 권한을 증명하지 않으며, 자동 입찰을 시작하지 않습니다.</p>
      <details><summary>네이버에서 초대하는 방법</summary><p>아래 그림은 설명을 위한 예시입니다.</p><ol className="member-advertiser__guide">
        <li><strong>광고 계정 선택</strong><div aria-hidden="true"><span>네이버 광고주센터</span><b>광고 계정 관리　›　내 광고 계정</b></div>광고 계정 관리에서 연결할 계정을 선택합니다.</li>
        <li><strong>회원 초대 열기</strong><div aria-hidden="true"><span>광고 계정</span><b>설정　›　권한 관리　›　회원 관리</b><b>회원 초대</b></div>설정에서 권한 관리와 회원 관리를 거쳐 회원 초대를 누릅니다.</li>
        <li><strong>키츠노드 초대</strong><div aria-hidden="true"><span>초대할 네이버 ID</span><b>kitsnode</b><span>권한 레벨</span><b>운영 조회 / 운영 관리</b></div>네이버 ID <strong>kitsnode</strong>를 입력하고 가입 여부를 확인한 뒤 원하는 권한을 선택해 초대합니다. 키츠노드가 수락해야 권한이 부여됩니다.</li>
      </ol><a href="https://ads.naver.com/" target="_blank" rel="noopener noreferrer">네이버 광고주센터 열기 ↗</a></details>
      <details><summary>광고 계정 ID 확인 방법</summary><p>아래 그림의 숫자는 예시입니다.</p><ol className="member-advertiser__guide"><li><strong>광고 계정 선택</strong><div aria-hidden="true"><span>네이버 광고주센터</span><b>광고 계정 관리　›　내 광고 계정</b></div>광고주센터에서 광고 계정 관리로 이동해 계정을 선택합니다.</li><li><strong>주소에서 ID 확인</strong><div aria-hidden="true"><span>브라우저 주소</span><b>… /ad-accounts/1234567 / …</b></div>광고계정 주소에서 <strong>/ad-accounts/</strong> 뒤에 표시되는 숫자를 확인합니다.</li></ol></details>
      <form onSubmit={event=>void save(event)}>
        <label>광고주명<input value={name} onChange={event=>setName(event.target.value)} maxLength={100} required disabled={loading||busy||loadError}/></label>
        <label>광고 계정 ID<input value={accountId} onChange={event=>setAccountId(event.target.value)} inputMode="numeric" maxLength={16} pattern="[1-9][0-9]{0,15}" required disabled={loading||busy||loadError}/></label>
        <button type="submit" disabled={loading||busy||loadError}>{busy?'저장 중…':'광고주 정보 저장'}</button>
      </form>
      <p>입력 정보 저장은 네이버 초대 발송이나 연결 완료가 아닙니다. 초대 후 권한 확인이 필요합니다.</p>
      {message&&<p role="status">{message}</p>}{loadError&&<button type="button" onClick={()=>setLoadAttempt(n=>n+1)}>다시 불러오기</button>}
    </div>
  </details>;
}
