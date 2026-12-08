// @ts-ignore Deno resolves npm imports at deployment.
import {createClient} from 'npm:@supabase/supabase-js@2.119.0';
import {createNaverAuthContext} from '../kitsnode-naver-agreement/auth-context.mjs';
import {createNaverProfileHandler} from './handler.mjs';
declare const Deno:{env:{get(name:string):string|undefined};serve(handler:(request:Request)=>Promise<Response>):void};
const url=Deno.env.get('SUPABASE_URL')||'',key=Deno.env.get('SUPABASE_ANON_KEY')||'';
if(url!=='https://bjpguxwqxlsteektkhwf.supabase.co'||!key)throw Error('invalid_configuration');
const authClient=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
Deno.serve(createNaverProfileHandler({authenticate:createNaverAuthContext({authClient})}));
