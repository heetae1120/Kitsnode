import { createClient } from '@supabase/supabase-js';
import { createSelectionGuard } from './selection-guard.mjs';

const $ = (id) => document.getElementById(id);
const config = window.KITS_ADMIN_CONFIG;
const message = (text) => { $('notice').textContent = text; };
let client, session, companies = [], companyId = '', signup = false, authRevision = 0;
const selectedCompany = createSelectionGuard();
const pendingInvite = new URLSearchParams(window.location.hash.slice(1)).get('invite');
if (pendingInvite) { history.replaceState(null,'',window.location.pathname + window.location.search); $('accept-form').elements.token.value = pendingInvite; }
const isSecureOrigin = (value) => { try { const u = new URL(value); return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname)); } catch { return false; } };
if (!config || !isSecureOrigin(config.supabaseUrl) || !isSecureOrigin(config.apiBaseUrl) || !config.supabasePublishableKey || config.supabasePublishableKey.includes('YOUR-')) {
  message('키츠노드 인증과 어드민 서버 연결을 설정해야 가입과 로그인을 사용할 수 있습니다.');
  $('auth-form').querySelectorAll('input,button').forEach((el) => { el.disabled = true; });
} else {
  // Shared Kitsnode Auth identity; admin membership and authorization are separate.
  client = createClient(config.supabaseUrl, config.supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false } });
}
async function api(path, options = {}) {
  const token = (await client.auth.getSession()).data.session?.access_token;
  if (!token) throw new Error('로그인이 만료되었습니다. 다시 로그인해 주세요.');
  const response = await fetch(new URL(path, config.apiBaseUrl), {
    method: options.method || 'GET', headers: { 'Authorization': `Bearer ${token}`, ...(options.body ? {'Content-Type':'application/json'} : {}) },
    ...(options.body ? {body: JSON.stringify(options.body)} : {}), credentials:'omit', cache:'no-store'
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(response.status === 403 ? '이 작업을 수행할 권한이 없습니다.' : '요청을 처리하지 못했습니다. 연결 상태를 확인해 주세요.');
  return data;
}
function view(isSignedIn) { $('auth').hidden = isSignedIn; $('workspace').hidden = !isSignedIn; $('signout').hidden = !isSignedIn; }
function mode(isSignup) { signup = isSignup; $('login-tab').setAttribute('aria-pressed', String(!signup)); $('signup-tab').setAttribute('aria-pressed',String(signup)); $('auth-submit').textContent=signup?'회원가입':'로그인'; $('auth-form').elements.password.autocomplete=signup?'new-password':'current-password'; message(''); }
$('login-tab').addEventListener('click',()=>mode(false)); $('signup-tab').addEventListener('click',()=>mode(true));
$('auth-form').addEventListener('submit', async (event)=>{
  event.preventDefault(); if(!client)return;
  const button=$('auth-submit'); button.disabled=true;
  try {
    const form=new FormData(event.currentTarget), email=String(form.get('email')).trim(), password=String(form.get('password'));
    const result=signup ? await client.auth.signUp({email,password}) : await client.auth.signInWithPassword({email,password});
    if(result.error) throw result.error;
    event.currentTarget.reset(); session=result.data.session; authRevision++;
    if(!session) { mode(false); message('이메일 확인 후 로그인해 주세요. 초대받았다면 확인을 마친 뒤 전달받은 초대 링크를 다시 열어 주세요.'); return; }
    view(true); try { await loadCompanies(); message('로그인했습니다.'); } catch { message('로그인했지만 회사 정보를 불러오지 못했습니다. 서버 연결을 확인해 주세요.'); }
  } catch { message('계정 정보를 확인하고 다시 시도해 주세요.'); } finally { button.disabled=false; }
});
$('signout').addEventListener('click',async()=>{ authRevision++; selectedCompany.select(''); session=null; companyId=''; if(client) await client.auth.signOut(); companies=[]; $('members').replaceChildren(); $('ads-results').replaceChildren(); $('ads-form').hidden=true; $('ad-request-form').hidden=true; $('invitation').hidden=true; $('invite-token').textContent=''; view(false); message('로그아웃했습니다.'); });
function option(value,label){const element=document.createElement('option');element.value=value;element.textContent=label;return element;}
async function loadCompanies() {
  const revision=authRevision; const result=await api('/companies'); if(revision!==authRevision || !session)return; companies=Array.isArray(result.companies)?result.companies:[];
  const select=$('company-select'); select.replaceChildren(option('','회사를 선택하세요'));
  for(const c of companies) select.append(option(c.id,c.name));
  if(companyId && companies.some(c=>c.id===companyId)) select.value=companyId; else {companyId='';selectedCompany.select('');$('members').replaceChildren();$('ads-results').replaceChildren();$('ads-form').hidden=true;$('ad-request-form').hidden=true;}
  $('team').hidden=!companyId || !companies.some(c=>c.id===companyId&&c.role==='owner'); if(companyId && !$('team').hidden) await loadMembers(); if(companyId) await loadAdConnections();
}
$('company-form').addEventListener('submit',async(event)=>{event.preventDefault();try{const name=String(new FormData(event.currentTarget).get('name')).trim();await api('/companies',{method:'POST',body:{name}});event.currentTarget.reset();await loadCompanies();message('회사 등록을 요청했습니다. 광고 계정은 별도 승인이 필요합니다.');}catch(error){message(error.message);}});
$('company-select').addEventListener('change',async(event)=>{companyId=event.target.value;selectedCompany.select(companyId);$('members').replaceChildren();$('team').hidden=!companyId || !companies.some(c=>c.id===companyId&&c.role==='owner');$('invitation').hidden=true;$('invite-token').textContent='';$('ads-results').replaceChildren();$('ads-form').hidden=true;$('ad-request-form').hidden=true;if(companyId){try{if(!$('team').hidden) await loadMembers(); await loadAdConnections();}catch(error){message(error.message);}}});
async function loadMembers(){
  const scope=selectedCompany.capture(); if(!selectedCompany.current(scope))return;
  const data=await api(`/companies/${encodeURIComponent(scope.companyId)}/members`);if(!selectedCompany.current(scope))return;const list=$('members');list.replaceChildren();
  const canManage=companies.some(c=>c.id===scope.companyId&&c.role==='owner'); $('invite-form').hidden=!canManage;
  for(const member of data.members||[]){const item=document.createElement('li');const label=document.createElement('span');label.textContent=`${member.email||member.user_id} · ${member.role} · ${member.status}`;item.append(label);
    if(canManage && member.user_id!==session?.user?.id){
      const role=document.createElement('select'); role.setAttribute('aria-label','구성원 역할');
      for(const [value,label] of [['viewer','조회 전용'],['ads','광고 담당'],['inventory','재고 담당'],['owner','관리자']]) role.append(option(value,label)); role.value=member.role;
      const status=document.createElement('select'); status.setAttribute('aria-label','구성원 상태');
      for(const [value,label] of [['active','활성'],['suspended','접근 정지'],['removed','제거']]) status.append(option(value,label)); status.value=member.status;
      const rights={};
      for(const [key,dbKey,label] of [['canReadAds','can_read_ads','광고 조회'],['canReadInventory','can_read_inventory','재고 조회'],['canEditInventory','can_edit_inventory','재고 수정'],['canEditSharedCalendar','can_edit_shared_calendar','공유 일정 수정']]){const wrap=document.createElement('label');wrap.className='permission';const box=document.createElement('input');box.type='checkbox';box.checked=member[dbKey]===true;rights[key]=box;wrap.append(box,document.createTextNode(label));item.append(wrap);}
      const save=document.createElement('button');save.type='button';save.textContent='권한 저장';save.addEventListener('click',async()=>{if(!selectedCompany.current(scope))return;try{const permissions=Object.fromEntries(Object.entries(rights).map(([key,box])=>[key,box.checked]));await api(`/companies/${encodeURIComponent(scope.companyId)}/members/${encodeURIComponent(member.user_id)}`,{method:'PATCH',body:{role:role.value,status:status.value,...permissions}});if(selectedCompany.current(scope)){await loadMembers();message('권한을 저장했습니다.');}}catch(error){message(error.message);}});item.append(role,status,save);
    }list.append(item);}

}
$('invite-form').addEventListener('submit',async(event)=>{event.preventDefault();const scope=selectedCompany.capture();if(!selectedCompany.current(scope))return;try{const form=new FormData(event.currentTarget);const data=await api(`/companies/${encodeURIComponent(scope.companyId)}/invitations`,{method:'POST',body:{email:String(form.get('email')).trim(),role:String(form.get('role'))}});if(!selectedCompany.current(scope))return;$('invite-token').textContent=data.inviteUrl||'';$('invitation').hidden=!data.inviteUrl;event.currentTarget.reset();message('초대 코드를 만들었습니다.');}catch(error){message(error.message);}});
$('accept-form').addEventListener('submit',async(event)=>{event.preventDefault();try{let token=String(new FormData(event.currentTarget).get('token')).trim();try {const url=new URL(token);token=new URLSearchParams(url.hash.slice(1)).get('invite')||'';} catch {} await api('/invitations/accept',{method:'POST',body:{inviteToken:token}});event.currentTarget.reset();await loadCompanies();message('초대를 수락했습니다. 회사를 선택해 주세요.');}catch(error){message(error.message);}});

async function loadAdConnections(){
  $('ads-results').replaceChildren(); $('ads-form').hidden=true; const scope=selectedCompany.capture(),current=scope.companyId; if(!selectedCompany.current(scope))return; $('ad-request-form').hidden=!companies.some(c=>c.id===current&&c.role==='owner');
  if(!companies.some(c=>c.id===current&&(c.role==='owner'||c.can_read_ads))){$('ads-status').textContent='광고 조회 권한이 없습니다.';return;}
  try{const data=await api(`/ad-connections?companyId=${encodeURIComponent(current)}`);if(!selectedCompany.current(scope))return;const select=$('ad-connection');select.replaceChildren(option('','광고 계정을 선택하세요'));
    for(const connection of data.connections||[])select.append(option(connection.connectionId,`승인 계정 ${connection.connectionId.slice(0,8)}`));
    const has=(data.connections||[]).length>0;$('ads-form').hidden=!has;$('ads-status').textContent=has?'승인된 광고 계정의 성과를 조회합니다.':'승인된 광고 계정이 없습니다.';
  }catch{if(selectedCompany.current(scope))$('ads-status').textContent='광고 조회 서비스를 연결하거나 관리자에게 권한을 확인해 주세요.';}
}
$('ads-form').addEventListener('submit',async(event)=>{event.preventDefault();const form=new FormData(event.currentTarget),selected=$('ad-connection').value,scope=selectedCompany.capture(),current=scope.companyId;if(!selectedCompany.current(scope))return;
  try{const query=new URLSearchParams({companyId:current,connectionId:selected,since:String(form.get('since')),until:String(form.get('until'))});const data=await api(`/ad-performance?${query}`);if(!selectedCompany.current(scope))return;const list=$('ads-results');list.replaceChildren();
    for(const row of data.rows||[]){const item=document.createElement('li');const sum=(key)=>row.hours.length&&row.hours.every(h=>typeof h[key]==='number') ? `${new Intl.NumberFormat('ko-KR').format(row.hours.reduce((total,h)=>total+h[key],0))}원` : '미확인';item.textContent=`${row.date} · 상품 ${row.productId} · ${row.status==='no_data'?'수집 자료 없음':`광고비 ${sum('spendWon')} · 구매 전환 매출 ${sum('purchaseRevenue')}`}`;list.append(item);}
    $('ads-status').textContent='데이터 범위 검증 전입니다. ROAS는 표시하지 않습니다.'; if(!(data.rows||[]).length)$('ads-status').textContent='선택한 기간의 성과 자료가 없습니다.';
  }catch(error){message(error.message);}
});

$('ad-request-form').addEventListener('submit',async(event)=>{event.preventDefault();const scope=selectedCompany.capture();if(!selectedCompany.current(scope))return;try{const customerId=String(new FormData(event.currentTarget).get('customerId')).trim();await api(`/companies/${encodeURIComponent(scope.companyId)}/ad-requests`,{method:'POST',body:{customerId}});if(!selectedCompany.current(scope))return;event.currentTarget.reset();message('광고 계정 연결을 신청했습니다. 소유 또는 위임 확인 후 연결됩니다.');}catch(error){message(error.message);}});
