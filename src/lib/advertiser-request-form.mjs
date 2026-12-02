// Portable advertiser input only. A request never grants execution permission.
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const money=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1000000000;
const target=(x,p)=>exact(x,['name','id'])&&text(x.name,100)&&(x.id===null||typeof x.id==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x.id));
export function requestFormPreferences(doc){
 if(!doc)return null;
 const notes=`[광고주 요청서 v1]\n${JSON.stringify({advertiser:doc.advertiser.name,target:doc.target,goal:doc.goal,notes:doc.preferences.notes})}`;
 if(notes.length>1000)return null;
 return {...doc.preferences,days:[...doc.preferences.days],notes};
}
export function parseRequestForm(input){
 let x;try{if(typeof input==='string'){if(input.length>16384)return null;x=JSON.parse(input);}else{x=structuredClone(input);}}catch{return null;}
 if(!exact(x,['kind','version','advertiser','target','goal','preferences'])||x.kind!=='kitsnode-advertiser-request'||x.version!==1||!exact(x.advertiser,['name','scopeId'])||!text(x.advertiser.name,100)||!(x.advertiser.scopeId===null||uuid(x.advertiser.scopeId))||!exact(x.target,['campaign','group','product'])||!target(x.target.campaign,'cmp')||!target(x.target.group,'grp')||!target(x.target.product,'nad'))return null;
 const g=x.goal,p=x.preferences;
 if(!exact(g,['objective','targetRoas','targetCpa','pcRank','mobileRank'])||!['sales','roas','clicks','exposure'].includes(g.objective)||!money(g.targetCpa)||!(g.targetRoas===null||Number.isFinite(g.targetRoas)&&g.targetRoas>0&&g.targetRoas<=100000)||!(g.pcRank===null||Number.isInteger(g.pcRank)&&g.pcRank>=1&&g.pcRank<=3)||!(g.mobileRank===null||Number.isInteger(g.mobileRank)&&g.mobileRank>=1&&g.mobileRank<=4))return null;
 if(!exact(p,['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes'])||!Array.isArray(p.days)||!p.days.length||p.days.length>7||p.days.some(v=>!Number.isInteger(v)||v<0||v>6)||new Set(p.days).size!==p.days.length||!Number.isInteger(p.startMinute)||p.startMinute<0||p.startMinute>=1440||!Number.isInteger(p.endMinute)||p.endMinute<=p.startMinute||p.endMinute>1440||![p.minBid,p.maxBid,p.dailyBudget].every(money)||p.minBid!==null&&p.maxBid!==null&&p.minBid>p.maxBid||typeof p.notes!=='string'||p.notes.length>200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(p.notes))return null;
 p.days.sort((a,b)=>a-b);
 return requestFormPreferences(x)?x:null;
}
export function requestFormText(doc){
 const labels={sales:'구매·매출',roas:'광고 수익률',clicks:'방문·클릭',exposure:'상품 노출'},time=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
 const p=doc.preferences,g=doc.goal,show=v=>v===null?'미지정':v;
 return [`키츠노드 광고 운영 요청서`, `광고주: ${doc.advertiser.name}`, ...[['캠페인',doc.target.campaign],['광고그룹',doc.target.group],['쇼핑 상품',doc.target.product]].map(([label,t])=>`${label}: ${t.name}${t.id?` (${t.id})`:''}`),`목표: ${labels[g.objective]}`,`목표 ROAS: ${show(g.targetRoas)} / 목표 구매당 비용: ${show(g.targetCpa)}원`,`요청 순위: PC ${show(g.pcRank)} / 모바일 ${show(g.mobileRank)}`,`운영 요일: ${p.days.map(d=>['월','화','수','목','금','토','일'][d]).join(', ')}`,`운영 시간: ${time(p.startMinute)}~${time(p.endMinute)} (한국 시간)`,`최소 CPC: ${show(p.minBid)}원 / 최대 CPC: ${show(p.maxBid)}원`,`일일 광고비 예산: ${show(p.dailyBudget)}원`,`추가 요청: ${p.notes||'없음'}`,`이 문서는 요청 조건이며 자동입찰 실행 승인이나 목표 달성 보장을 뜻하지 않습니다.`].join('\n');
}
export function storedRequestForm(preferences){
 if(!object(preferences)||typeof preferences.notes!=='string'||!preferences.notes.startsWith('[광고주 요청서 v1]\n'))return null;
 try{const stored=JSON.parse(preferences.notes.slice('[광고주 요청서 v1]\n'.length));if(!exact(stored,['advertiser','target','goal','notes']))return null;return parseRequestForm({kind:'kitsnode-advertiser-request',version:1,advertiser:{name:stored.advertiser,scopeId:null},target:stored.target,goal:stored.goal,preferences:{...preferences,notes:stored.notes}});}catch{return null;}
}
export function requestFormMatchesTarget(doc,context){
 if(!doc||!context)return false;
 return [['campaign','campaignId','campaignName'],['group','groupId','groupName'],['product','productId','productName']].every(([key,id,name])=>doc.target[key].id!==null?doc.target[key].id===context[id]:doc.target[key].name===context[name]);
}
