import {createPortal} from 'react-dom';
import {useEffect,useRef} from 'react';
import type {AdvertisingProfile} from './saved-advertising-profiles';
import {startTiming,type StartPlan} from './operation-start-flow';
const when=(x:number|null)=>x===null?'예정 없음':new Date(x).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
export function OperationStartConfirmation({profile,plan,busy,onConfirm,onCancel}:{profile:AdvertisingProfile;plan:StartPlan|null;busy:boolean;onConfirm:()=>void;onCancel:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);useEffect(()=>{const node=dialog.current;if(!node)return;node.showModal();return()=>{node.close();};},[]);const timing=startTiming(profile);
 return createPortal(<dialog ref={dialog} className="operation-start-dialog" aria-labelledby="operation-start-title" onCancel={e=>{e.preventDefault();if(!busy)onCancel();}}>
  <h3 id="operation-start-title">운영 시작 최종 확인</h3><strong>{profile.name}</strong>
  <p>{profile.schedule.endAction==='bid_only'?(timing.inside?'지금 자동입찰을 시작합니다. 광고 ON/OFF는 현재 상태를 유지합니다.':`입찰 조정은 ${when(timing.startsAtMs)}에 시작합니다. 광고 ON/OFF는 유지합니다.`):timing.inside?'지금 광고와 자동입찰을 시작합니다.':`광고는 ${when(timing.startsAtMs)}에 켜집니다.`}</p>
  {profile.schedule.endAction==='stop_ad'&&<p>광고 시작 시 캠페인을 먼저 확인합니다. 꺼져 있으면 켜고, 이미 켜져 있으면 유지한 뒤 이 그룹과 자동입찰을 시작합니다. 캠페인을 켜면 같은 캠페인의 다른 ON 그룹도 집행될 수 있습니다.</p>}
  <dl><div><dt>대표 키워드</dt><dd>{profile.representativeKeyword} · PC 쇼핑검색</dd></div><div><dt>입찰 범위</dt><dd>{profile.settings.minBid.toLocaleString('ko-KR')}~{profile.settings.maxBid.toLocaleString('ko-KR')}원 · 1회 {profile.settings.maxChange.toLocaleString('ko-KR')}원</dd></div><div><dt>목표 순위</dt><dd>{[...new Set(profile.settings.windows.map(w=>w.pcRank))].join('·')}위</dd></div><div><dt>입찰 조정 중지 기준</dt><dd>{profile.settings.dailyBudget?.toLocaleString('ko-KR')}원</dd></div><div><dt>이번 종료</dt><dd>{when(timing.endsAtMs)} · {profile.schedule.endAction==='stop_ad'?'자동입찰·그룹 광고 OFF':'입찰 조정 중지·광고 유지'}</dd></div></dl>
  <p>운영 시간: {profile.settings.windows.map(w=>`${'월화수목금토일'[w.day]} ${String(Math.floor(w.startMinute/60)).padStart(2,'0')}:${String(w.startMinute%60).padStart(2,'0')}~${String(Math.floor(w.endMinute/60)).padStart(2,'0')}:${String(w.endMinute%60).padStart(2,'0')}`).join(' · ')} (한국 시간)</p>
  {plan&&<section aria-label="자동 적용할 광고 준비"><h4>함께 적용할 제외 검색어</h4>{plan.groups.map(g=><p key={g.groupId}>{g.profileName}: 추가 {g.add.map(k=>k.keyword).join(', ')||'없음'} · 프로그램 등록 항목 삭제 {g.remove.map(k=>k.keyword).join(', ')||'없음'} · 기존 항목 {g.preserve.length}개 유지</p>)}</section>}
  <p className="scope-note">그룹 광고 OFF는 같은 그룹의 모든 상품에 적용됩니다. 예약 운영 중에는 프로그램 실행과 로그인을 유지해 주세요.</p>
  <button type="button" className="primary-action" disabled={busy||timing.startsAtMs===null} onClick={onConfirm}>{busy?'적용·광고 상태 확인 중…':timing.inside?'확인 후 지금 시작':'확인 후 예약 등록'}</button>
  <button type="button" disabled={busy} onClick={onCancel}>취소</button>
 </dialog>,document.body);
}
