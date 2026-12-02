import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;managedConnections?:unknown;executionHost?:unknown};
host.managedConnections={request:(input:unknown)=>host.fixtureCall('managed-connections:request',input)};
host.executionHost={status:()=>host.fixtureCall('execution-host:status')};
