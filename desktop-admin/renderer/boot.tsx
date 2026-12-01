import React from 'react';
import {createRoot} from 'react-dom/client';
import {RequestWorkspace} from './request-workspace';
const root=document.getElementById('advertiser-requests');
// No production adapter is wired. The renderer cannot obtain credentials or IPC.
if(root) createRoot(root).render(<RequestWorkspace/>);
