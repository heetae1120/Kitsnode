// Synthetic browser adapter to the actual main-side IPC handlers installed by
// the test process. No credentials or accounts leave the localhost fixture.
type FixtureWindow=Window&{
 fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;
 adminSession?:unknown;adminAccounts?:unknown;advertiserRequests?:unknown;adminCatalog?:unknown;productDrafts?:unknown;
};
const host=window as unknown as FixtureWindow;
host.adminSession={status:()=>host.fixtureCall('session:status'),login:(input:unknown)=>host.fixtureCall('session:login',input),logout:()=>host.fixtureCall('session:logout')};
host.adminAccounts={list:()=>host.fixtureCall('admin-accounts:list')};
host.advertiserRequests={read:(scopeId:string)=>host.fixtureCall('advertiser-request:read',{scopeId}),save:(input:unknown)=>host.fixtureCall('advertiser-request:save',input)};
host.adminCatalog={read:(input:unknown)=>host.fixtureCall('admin-catalog:read',input)};
host.productDrafts={read:(input:unknown)=>host.fixtureCall('product-drafts:read',input),save:(input:unknown)=>host.fixtureCall('product-drafts:save',input)};
void Promise.resolve().then(()=>{
 const fixtureKind=(window as unknown as {componentFixtureKind?:string}).componentFixtureKind??(!document.getElementById('autobid-workspace')?'requests':null);
 if(fixtureKind)void import('./connected-component-harness').then(x=>x.mountComponentHarness(fixtureKind));else void import('../renderer/boot');
});
export {};
