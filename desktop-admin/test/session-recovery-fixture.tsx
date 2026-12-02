import React from 'react';
import {createRoot} from 'react-dom/client';
import {AdminLogin} from '../renderer/admin-login';
const call=(window as unknown as {fixtureCall:(action:string,input?:unknown)=>Promise<unknown>}).fixtureCall;
const session={status:()=>call('status'),recovery:()=>call('recovery'),login:(input:{loginId:string;password:string})=>call('login',input),logout:()=>call('logout')};
createRoot(document.getElementById('root')!).render(<AdminLogin enabled session={session}/>);
