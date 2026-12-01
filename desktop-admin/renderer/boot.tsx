import React from 'react';
import {createRoot} from 'react-dom/client';
import {DesktopRequestRoot} from './desktop-request-root';
const root=document.getElementById('advertiser-requests');
// No production adapter is wired. The renderer cannot obtain credentials or IPC.
if(root) createRoot(root).render(<DesktopRequestRoot/>);
