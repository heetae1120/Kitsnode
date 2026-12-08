import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;performanceReports?:unknown};
host.performanceReports={generate:(input:unknown)=>host.fixtureCall('performance-reports:generate',input),save:(input:unknown)=>host.fixtureCall('performance-reports:save',input)};

(window as unknown as {componentFixtureKind?:string}).componentFixtureKind='performance';
