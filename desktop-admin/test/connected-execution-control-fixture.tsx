import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;executionControls?:unknown};
host.executionControls={status:(input:unknown)=>host.fixtureCall('execution-control:status',input),start:(input:unknown)=>host.fixtureCall('execution-control:start',input),stop:(input:unknown)=>host.fixtureCall('execution-control:stop',input)};
