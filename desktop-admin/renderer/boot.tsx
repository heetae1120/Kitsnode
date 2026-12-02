import React from 'react';
import {createRoot} from 'react-dom/client';
import {DesktopRequestRoot} from './desktop-request-root';
import {AdminLogin} from './admin-login';
import {BiddingWorkspace} from './bidding-workspace';
import {ConnectedAdminDesktop} from './connected-admin-desktop';
const root=document.getElementById('advertiser-requests');
const biddingRoot=document.getElementById('autobid-workspace');
const connectionRoot=document.getElementById('advertiser-connection');

// Only an explicitly injected main-process preload provides this API.
const authRoot=document.getElementById('admin-login');
const auth=(window as unknown as {adminSession?:Parameters<typeof AdminLogin>[0]['session']}).adminSession;
const api=window as unknown as {adminAccounts?:Parameters<typeof ConnectedAdminDesktop>[0]['accounts'];advertiserRequests?:Parameters<typeof ConnectedAdminDesktop>[0]['requests'];adminCatalog?:Parameters<typeof ConnectedAdminDesktop>[0]['catalog'];productDrafts?:Parameters<typeof ConnectedAdminDesktop>[0]['drafts'];performanceReports?:Parameters<typeof ConnectedAdminDesktop>[0]['performanceReports'];dailyBudgets?:Parameters<typeof ConnectedAdminDesktop>[0]['dailyBudgets'];executionControls?:Parameters<typeof ConnectedAdminDesktop>[0]['executionControls'];rulePreparation?:Parameters<typeof ConnectedAdminDesktop>[0]['rulePreparation'];executionHost?:Parameters<typeof ConnectedAdminDesktop>[0]['executionHost'];managedConnections?:Parameters<typeof ConnectedAdminDesktop>[0]['managedConnections']};
if(authRoot&&root&&auth&&api.adminAccounts&&api.advertiserRequests){
 createRoot(authRoot).render(<ConnectedAdminDesktop session={auth} accounts={api.adminAccounts} requests={api.advertiserRequests} requestHost={root} {...(connectionRoot?{connectionHost:connectionRoot}:{})} performanceReports={api.performanceReports} dailyBudgets={api.dailyBudgets} executionControls={api.executionControls} rulePreparation={api.rulePreparation} executionHost={api.executionHost} managedConnections={api.managedConnections} {...(biddingRoot&&api.adminCatalog&&api.productDrafts?{productHost:biddingRoot,catalog:api.adminCatalog,drafts:api.productDrafts}:{})}/>);
 const notice=document.querySelector<HTMLElement>('.notice');if(notice)notice.hidden=true;
}else{
 if(root)createRoot(root).render(<DesktopRequestRoot/>);
 if(authRoot)createRoot(authRoot).render(<AdminLogin enabled={!!auth} session={auth}/>);
}

// No production snapshots or save adapter are injected.
if(biddingRoot&&!(auth&&api.adminAccounts&&api.advertiserRequests&&api.adminCatalog&&api.productDrafts)) createRoot(biddingRoot).render(<BiddingWorkspace/>);
