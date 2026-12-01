import React from 'react';
import {createRoot} from 'react-dom/client';
import {DesktopRequestRoot} from './desktop-request-root';
import {AdminLogin} from './admin-login';
const root=document.getElementById('advertiser-requests');
// The production entry point supplies no preload, session or request adapter.
if(root) createRoot(root).render(<DesktopRequestRoot/>);

// Only an explicitly injected main-process preload provides this API.
const authRoot=document.getElementById('admin-login');
const auth=(window as unknown as {adminSession?:Parameters<typeof AdminLogin>[0]['session']}).adminSession;
if(authRoot) createRoot(authRoot).render(<AdminLogin enabled={!!auth} session={auth}/>);
