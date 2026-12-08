declare global {interface Window{operationsNavigationCall:(channel:string,input?:Record<string,unknown>)=>Promise<unknown>}}
const api=window as unknown as Record<string,unknown>;
const call=(channel:string,input?:Record<string,unknown>)=>window.operationsNavigationCall(channel,input);
api.adminSession={status:()=>call('session.status'),login:(input:Record<string,unknown>)=>call('session.login',input),logout:()=>call('session.logout')};
api.adminAccounts={list:()=>call('accounts.list')};
api.managedConnections={request:(input:Record<string,unknown>)=>call('connections.request',input)};
api.advertiserRequests={read:(connectionId:string)=>call('requests.read',{connectionId}),save:(input:Record<string,unknown>)=>call('requests.save',input)};
api.adminCatalog={read:(input:Record<string,unknown>)=>call('catalog.read',input)};
api.productDrafts={read:(input:Record<string,unknown>)=>call('drafts.read',input),readExact:(input:Record<string,unknown>)=>call('drafts.read',input),save:(input:Record<string,unknown>)=>call('drafts.save',input)};
api.registeredProducts={list:(input:Record<string,unknown>)=>call('portfolio.list',input)};
api.advertisingProfiles={snapshot:(input:Record<string,unknown>)=>call('profiles.snapshot',{...input,action:'list'}),request:(input:Record<string,unknown>)=>call('profiles.request',input)};
api.profileExecution={start:(input:Record<string,unknown>)=>call('profile.start',input),stop:(input:Record<string,unknown>)=>call('profile.stop',input)};
api.groupAdvertising={request:(input:Record<string,unknown>)=>call('group-advertising',input)};
api.exposureObservations={read:(input:Record<string,unknown>)=>call('exposure.read',input)};
void import('../renderer/boot');
export {};
