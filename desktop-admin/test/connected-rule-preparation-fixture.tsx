import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;rulePreparation?:unknown;executionControls?:unknown};
host.rulePreparation={prepare:(input:unknown)=>host.fixtureCall('rule-preparation:prepare',input),save:(input:unknown)=>host.fixtureCall('rule-preparation:save',input),approve:(input:unknown)=>host.fixtureCall('rule-preparation:approve',input)};
host.executionControls={status:(input:unknown)=>host.fixtureCall('execution-control:status',input),start:(input:unknown)=>host.fixtureCall('execution-control:start',input),stop:(input:unknown)=>host.fixtureCall('execution-control:stop',input)};

(window as unknown as {componentFixtureKind?:string}).componentFixtureKind='rule';
