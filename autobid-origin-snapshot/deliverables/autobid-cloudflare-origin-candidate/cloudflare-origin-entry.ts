// REVIEW ONLY: origin-aware, mock-only CF Edge entry. Deploy only after the
// source SQL and scope-bound 5000/deadline candidates are reviewed/applied.
import {makeMockEdgeAlias} from './cloudflare-origin-alias.mjs';
declare const Deno:{env:{get(k:string):string|undefined};serve(h:(req:Request)=>Promise<Response>):void};
const keys=['KITS_AUTOBID_CF_MOCK_ENABLED','KITS_AUTOBID_FORMAL_CRON_ENABLED','KITS_AUTOBID_MOCK_CRON_ENABLED','KITS_AUTOBID_CF_MOCK_SECRET','KITS_AUTOBID_FORMAL_SCOPE_ID','SUPABASE_SERVICE_ROLE_KEY','NAVER_SEARCHAD_API_KEY','NAVER_SEARCHAD_SECRET_KEY'];
const env:Record<string,string|undefined>={};
for(const k of keys.slice(0,3))env[k]=Deno.env.get(k);
if(keys.slice(0,3).every(k=>env[k]==='true'))for(const k of keys.slice(3))env[k]=Deno.env.get(k);
Deno.serve(makeMockEdgeAlias({env}));
