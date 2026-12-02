import {useEffect,useRef,useState} from 'react';
import {parseRequestForm,requestFormPreferences,requestFormText,type AdvertiserRequestForm} from '../../src/lib/advertiser-request-form.mjs';
import type {AdvertiserRequest} from '../../src/lib/advertiser-request';

export function AdvertiserRequestImport({scopeId,advertiserName,save}:{scopeId:string;advertiserName:string;save:(preferences:AdvertiserRequest)=>Promise<boolean>}){
 const [raw,setRaw]=useState(''),[preview,setPreview]=useState<AdvertiserRequestForm|null>(null),[confirmed,setConfirmed]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const active=useRef(true),sequence=useRef(0),saving=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;sequence.current++;};},[]);
 function replace(value:string){sequence.current++;setRaw(value);setPreview(null);setConfirmed(false);setMessage('');}
 async function readFile(file:File|undefined){
  if(!file)return;const ticket=++sequence.current;setPreview(null);setConfirmed(false);
  if(file.size>16384){setMessage('요청서 파일은 16KB 이하여야 합니다.');return;}
  try{const value=await file.text();if(active.current&&ticket===sequence.current){setRaw(value);setMessage('파일을 불러왔습니다. 내용 검토를 눌러 주세요.');}}catch{if(active.current&&ticket===sequence.current)setMessage('파일을 읽지 못했습니다.');}
 }
 function review(){
  const doc=parseRequestForm(raw);setConfirmed(false);
  if(!doc){setPreview(null);setMessage('요청서 형식·대상·요일·시간·금액을 확인해 주세요. 추가 요청은 200자 이내입니다.');return;}
  if(doc.advertiser.scopeId!==null&&doc.advertiser.scopeId!==scopeId){setPreview(null);setMessage('요청서의 광고주 연결이 현재 선택한 광고주와 다릅니다.');return;}
  setPreview(doc);setMessage('');
 }
 async function apply(){
  if(!preview||!confirmed||saving.current)return;const preferences=requestFormPreferences(preview);if(!preferences)return;
  saving.current=true;setBusy(true);const ticket=sequence.current;
  try{const ok=await save(preferences);if(active.current&&ticket===sequence.current){setMessage(ok?'요청사항을 저장했습니다. 상품 설정에서 실제 캠페인·그룹·상품을 맞춰 초안을 확인해 주세요.':'저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.');setConfirmed(false);}}catch{if(active.current&&ticket===sequence.current)setMessage('저장 결과를 확인하지 못했습니다. 다시 불러와 확인해 주세요.');}
  finally{if(active.current){saving.current=false;setBusy(false);}}
 }
 return <details className="advertiser-request-import"><summary>광고주 작성 요청서 가져오기</summary>
  <p>광고주가 작성한 JSON 파일을 열거나 내용을 붙여 넣으세요. 저장해도 자동입찰은 시작되지 않습니다.</p>
  <label>요청서 JSON 파일<input type="file" accept=".json,application/json" disabled={busy} onChange={event=>void readFile(event.target.files?.[0])}/></label>
  <label>요청서 JSON<textarea aria-label="요청서 JSON" value={raw} maxLength={16384} rows={7} disabled={busy} onChange={event=>replace(event.target.value)}/></label>
  <button type="button" disabled={busy||!raw.trim()} onClick={review}>요청서 내용 검토</button>
  {preview&&<section aria-label="가져온 요청서 검토"><h3>저장 대상: {advertiserName}</h3><pre className="request-form-preview">{requestFormText(preview)}</pre><p>전달받은 이름·ID입니다. 상품 설정에서 실제 조회 대상과 일치하는지 확인해 사용합니다.</p><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>이 요청서가 선택한 광고주의 캠페인·광고그룹·상품 조건임을 확인했습니다.</label><button type="button" disabled={busy||!confirmed} onClick={()=>void apply()}>{busy?'저장 중…':'확인한 요청사항 저장'}</button></section>}
  <p role="status">{message}</p>
 </details>;
}
