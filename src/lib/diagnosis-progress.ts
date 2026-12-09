/**
 * In-progress diagnosis, kept in this browser (localStorage) so a visitor can leave and continue later.
 * Nothing here is sent to a server. Saved diagnoses ('내 진단서') are a separate store and are never touched.
 */
/** 'style' is BUSINESS STYLE (/tools/style/): kept apart, so it never replaces a PLAYER draft. */
export type ProgressTool='player'|'starter'|'style';
export type SavedProgress<T>={version:1;tool:ProgressTool;savedAt:string;step:string;name:string;data:T};

const KEY:Record<ProgressTool,string>={player:'kitsnode-progress-player-v1',starter:'kitsnode-progress-starter-v1',style:'kitsnode-progress-style-v1'};
/** A draft older than this is treated as abandoned and removed. */
export const PROGRESS_MAX_AGE_MS=30*24*60*60*1000;

function store():Storage|null{try{return window.localStorage;}catch{return null;}}

export function loadProgress<T>(tool:ProgressTool,now=Date.now()):SavedProgress<T>|null{
 const s=store();if(!s)return null;
 try{
  const raw=s.getItem(KEY[tool]);if(!raw)return null;
  const p=JSON.parse(raw) as SavedProgress<T>;
  const at=Date.parse(p?.savedAt);
  if(!p||p.version!==1||p.tool!==tool||!Number.isFinite(at)||now-at>PROGRESS_MAX_AGE_MS||!p.data||typeof p.data!=='object'){s.removeItem(KEY[tool]);return null;}
  return {...p,step:typeof p.step==='string'?p.step.slice(0,60):'',name:typeof p.name==='string'?p.name.slice(0,100):''};
 }catch{try{s.removeItem(KEY[tool]);}catch{/* ignore */}return null;}
}

/** Returns the save time, or null when the browser refuses storage. */
export function saveProgress<T>(tool:ProgressTool,data:T,meta:{step:string;name:string},now=new Date()):string|null{
 const s=store();if(!s)return null;
 const savedAt=now.toISOString();
 try{s.setItem(KEY[tool],JSON.stringify({version:1,tool,savedAt,step:meta.step,name:meta.name,data} satisfies SavedProgress<T>));return savedAt;}catch{return null;}
}

export function clearProgress(tool:ProgressTool){try{store()?.removeItem(KEY[tool]);}catch{/* ignore */}}

export function savedTimeLabel(iso:string,now=new Date()){
 const d=new Date(iso);
 const time=d.toLocaleTimeString('ko-KR',{hour:'numeric',minute:'2-digit'});
 return d.toDateString()===now.toDateString()?`오늘 ${time}`:`${d.toLocaleDateString('ko-KR',{month:'long',day:'numeric'})} ${time}`;
}
