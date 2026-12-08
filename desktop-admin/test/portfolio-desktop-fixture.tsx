import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;registeredProducts?:unknown;managedConnections?:unknown};
host.registeredProducts={list:(input:unknown)=>host.fixtureCall('portfolio:list',input)};

host.managedConnections={request:(input:unknown)=>host.fixtureCall('managed-connections:request',input)};
