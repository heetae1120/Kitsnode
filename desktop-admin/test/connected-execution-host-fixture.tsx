import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string)=>Promise<unknown>;executionHost?:unknown};
host.executionHost={status:()=>host.fixtureCall('execution-host:status')};
