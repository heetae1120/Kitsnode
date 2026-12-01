import React from 'react';
import {createRoot} from 'react-dom/client';
import {AutobidMemberConsent} from '../../src/components/store/autobid-member-consent';
createRoot(document.getElementById('root')!).render(<AutobidMemberConsent enabled/>);
