import './connected-desktop-fixture';
const host=window as unknown as {fixtureCall:(channel:string,...args:unknown[])=>Promise<unknown>;dailyBudgets?:unknown};
host.dailyBudgets={status:(input:unknown)=>host.fixtureCall('daily-budget:status',input)};

(window as unknown as {componentFixtureKind?:string}).componentFixtureKind='daily';
