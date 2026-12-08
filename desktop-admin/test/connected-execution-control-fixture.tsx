import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;executionControls?:unknown;managedConnections?:unknown};
host.executionControls={startSaved:(input:unknown)=>host.fixtureCall('execution-control:start_saved',input),status:(input:unknown)=>host.fixtureCall('execution-control:status',input),start:(input:unknown)=>host.fixtureCall('execution-control:start',input),stop:(input:unknown)=>host.fixtureCall('execution-control:stop',input)};

host.managedConnections={request:(input:unknown)=>host.fixtureCall('managed-connections:request',input)};

(window as unknown as {componentFixtureKind?:string}).componentFixtureKind='execution';
