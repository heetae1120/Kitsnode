import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidServerRuntime} from './autobid-server-runtime.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';

const ruleId = '11111111-1111-4111-8111-111111111111';
const slotId = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const start = Date.parse('2026-11-30T00:00:00Z');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  let time = start + 1, bid = 600, pending, budget = true, authority = true, claimed = false, sends = 0;
  const events = [], finishes = [], phases = [];
  const window = {day: 0, startMinute: 540, endMinute: 600, pcRank: 1, mobileRank: 2, maxBid: 900};
  const executionStore = {
    async claim(x) {
      if (claimed) return null;
      claimed = true;
      return {...x, attemptId, slotMs: x.expectedSlotMs, customerId: '123', campaignId: 'cmp-1', groupId: 'grp-1', productId: 'nad-1', confirmedBid: 600, minBid: 50, maxBid: 1000, windowMaxBid: 900, maxChange: 100, windowStartsAtMs: start, windowEndsAtMs: start + 3600000, singleWriterAgreement: true, windows: [window]};
    },
    async markSendingWithBudget() {return budget && authority;},
    async finish(x) {finishes.push(x); return {recorded: true, controlState: authority ? 'running' : 'stopped'};},
    async stop() {authority = false; return {stopped: true, inFlight: false};},
  };
  const quote = (device, position, value) => ({ok: true, kind: 'product', targetId: 'nad-1', device, deviceEchoed: true, execution: 'disabled', position, bid: value, fetchedAt: time});
  const deps = {
    enabled: true, executionStore,
    discoveryStore: {listDue: async ({scheduledAtMs}) => ({slotMs: scheduledAtMs, items: [{ruleId, ruleVersion: 1}], nextCursor: null})},
    observe: async x => {events.push(x); return {ok: true};},
    verifyBudget: async ({phase}) => {phases.push(phase); return budget;},
    verifyFinalBidLimit: async () => true,
    verifyAuthority: async () => authority,
    verifyEstimateBasis: async () => true,
    now: () => time, newId: () => slotId,
    setTimer: fn => {pending = fn; return 1;}, clearTimer: () => {pending = null;},
    read: async () => ({customerId: '123', campaignId: 'cmp-1', groupId: 'grp-1', productId: 'nad-1', groupCampaignId: 'cmp-1', productGroupId: 'grp-1', productType: 'SHOPPING_PRODUCT_AD', campaignActive: true, groupActive: true, productActive: true, naverAutoBidInactive: true, useGroupBid: false, bid, observedAt: time}),
    estimate: async () => ({pc: quote('PC', 1, 800), mobile: quote('MOBILE', 2, 700)}),
    adapterFor: async () => ({changeAndVerify: async x => {sends++; bid = x.desiredBid; return {status: 'observed_applied', previousBid: x.expectedBid, appliedBid: bid, retry: 'disabled'};}}),
  };
  return {deps, events, finishes, phases, get sends() {return sends;}, setBudget: x => {budget = x;}, setTime: x => {time = x;}, fire: async () => {const fn = pending; pending = null; fn(); await flush();}};
}

test('default disabled constructs no timer, transport or store work', async () => {
  const runtime = createAutobidServerRuntime({setTimer: () => {throw Error('unexpected');}});
  assert.equal(runtime.start(), false);
  assert.equal(runtime.status(), 'disabled');
  await runtime.stop();
});

test('host, discovery, decision, budget and execution share one acknowledged path', async () => {
  const f = fixture(), runtime = createAutobidServerRuntime(f.deps);
  assert.equal(runtime.start(), true);
  assert.equal(f.sends, 0);
  f.setTime(start + 600000); await f.fire();
  assert.equal(f.sends, 1);
  assert.equal(f.finishes[0].status, 'applied');
  assert.deepEqual(f.phases, ['before_send', 'before_write']);
  assert.equal(f.events.find(x => x.event === 'host_tick').status, 'completed');
  await runtime.stop();
});

test('missing transactional budget store is rejected rather than falling back to old intent method', () => {
  const f = fixture(); delete f.deps.executionStore.markSendingWithBudget;
  f.deps.executionStore.markSending = async () => true;
  assert.throws(() => createAutobidServerRuntime(f.deps), /invalid_dependencies/);
});

test('invalid dependencies and scheduler limits fail before any timer is installed', () => {
  const invalid = [
    {read: undefined}, {estimate: undefined}, {adapterFor: undefined},
    {verifyAuthority: undefined}, {verifyEstimateBasis: undefined},
    {verifyBudget: undefined}, {verifyFinalBidLimit: undefined},
    {discoveryStore: {}}, {observe: undefined}, {now: null},
    {setTimer: null}, {clearTimer: null}, {newId: null},
    {pageSize: 0}, {maxRules: 1001}, {maxLatenessMs: 600000},
  ];
  for (const override of invalid) {
    const f = fixture(); let timers = 0;
    assert.throws(() => createAutobidServerRuntime({...f.deps, setTimer: () => {timers++;}, ...override}), /invalid_dependencies/);
    assert.equal(timers, 0);
    assert.equal(f.sends, 0);
  }
});

test('exhausted or unknown budget blocks sending and records an attention tick', async () => {
  for (const budget of [false, undefined]) {
    const f = fixture(); f.setBudget(budget);
    const runtime = createAutobidServerRuntime(f.deps); runtime.start();
    f.setTime(start + 600000); await f.fire();
    assert.equal(f.sends, 0); assert.equal(f.finishes[0].status, 'blocked');
    assert.equal(f.events.find(x => x.event === 'host_tick').status, 'attention');
    await runtime.stop();
  }
});

test('budget reaching its limit during atomic intent commit prevents transport construction', async () => {
  const f = fixture(); let built = 0;
  f.deps.adapterFor = async () => {built++; throw Error('unexpected');};
  f.deps.executionStore.markSendingWithBudget = async () => {f.setBudget(false); return false;};
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); await f.fire();
  assert.equal(built, 0); assert.equal(f.finishes[0].status, 'blocked');
  await runtime.stop();
});

test('loss of budget evidence after intent is unconfirmed without a provider call', async () => {
  const f = fixture();
  f.deps.executionStore.markSendingWithBudget = async () => {f.setBudget(false); return true;};
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); await f.fire();
  assert.equal(f.sends, 0); assert.equal(f.finishes[0].status, 'unconfirmed');
  await runtime.stop();
});

test('unacknowledged scheduler observations prevent all account reads and writes', async () => {
  const f = fixture(); f.deps.observe = async () => undefined;
  f.deps.discoveryStore.listDue = async () => {throw Error('unexpected');};
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); await f.fire();
  assert.equal(f.sends, 0); assert.equal(f.finishes.length, 0);
  assert.equal(runtime.status(), 'attention'); await runtime.stop();
});

test('persisted rule stop during planning prevents dispatch', async () => {
  const f = fixture(); let runtime;
  f.deps.estimate = async () => {await runtime.stopRule({ruleId, actorId: ruleId, operationId: slotId}); return null;};
  runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); await f.fire();
  assert.equal(f.sends, 0);
  assert.equal(f.finishes[0].status, 'blocked'); await runtime.stop();
});

test('two hosts cannot send the same durable rule claim twice', async () => {
  const f = fixture(); let firstWake, secondWake;
  const first = createAutobidServerRuntime({...f.deps, setTimer: fn => {firstWake = fn; return 1;}});
  const second = createAutobidServerRuntime({...f.deps, setTimer: fn => {secondWake = fn; return 2;}});
  first.start(); second.start(); f.setTime(start + 600000);
  firstWake(); secondWake(); await flush();
  assert.equal(f.sends, 1); assert.equal(f.finishes.length, 1);
  await Promise.all([first.stop(), second.stop()]);
});

test('sleep never turns old ten-minute slots into new execution attempts', async () => {
  const f = fixture(), runtime = createAutobidServerRuntime(f.deps);
  runtime.start(); f.setTime(start + 1800000); await f.fire();
  assert.equal(f.sends, 0); assert.equal(f.finishes.length, 0);
  assert.equal(f.events.find(x => x.event === 'host_ticks_missed').count, 2);
  assert.equal(f.events.find(x => x.event === 'host_tick').reason, 'missed_tick');
  await runtime.stop();
});

test('host stop drains an in-flight uncertain request without retry or rearming', async () => {
  const f = fixture(); let enter, release;
  const entered = new Promise(resolve => {enter = resolve;});
  const gate = new Promise(resolve => {release = resolve;});
  let attempts = 0, timerCalls = 0;
  f.deps.adapterFor = async () => ({changeAndVerify: async () => {
    attempts++; enter(); await gate; throw Error('synthetic timeout');
  }});
  let wake;
  f.deps.setTimer = fn => {timerCalls++; wake = fn; return 1;};
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); wake(); await entered;
  let stopped = false;
  const draining = runtime.stop().then(() => {stopped = true;});
  await flush(); assert.equal(stopped, false);
  release(); await draining;
  assert.equal(f.finishes[0].status, 'unconfirmed');
  assert.equal(attempts, 1); assert.equal(timerCalls, 1);
  assert.equal(runtime.status(), 'stopped'); assert.equal(runtime.start(), false);
});

test('a discovery response arriving after sleep cannot start a stale account read or write', async () => {
  const f = fixture(); let entered, release, reads = 0;
  const arrived = new Promise(resolve => {entered = resolve;});
  const waiting = new Promise(resolve => {release = resolve;});
  f.deps.discoveryStore.listDue = async ({scheduledAtMs}) => {
    entered(); await waiting;
    return {slotMs: scheduledAtMs, items: [{ruleId, ruleVersion: 1}], nextCursor: null};
  };
  f.deps.read = async () => {reads++; throw Error('unexpected account read');};
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); const firing = f.fire(); await arrived;
  f.setTime(start + 2400001); release(); await firing; await flush();
  assert.equal(reads, 0); assert.equal(f.sends, 0); assert.equal(f.finishes.length, 0);
  assert.equal(f.events.find(x => x.event === 'host_tick').reason, 'deadline_exceeded');
  assert.equal(f.events.find(x => x.event === 'host_ticks_missed').count, 3);
  await runtime.stop();
});

test('discovery outage recovers only at the next fresh boundary without replaying the failed slot', async () => {
  const f = fixture(), slots = []; let connected = false;
  f.deps.discoveryStore.listDue = async ({scheduledAtMs}) => {
    slots.push(scheduledAtMs);
    if (!connected) throw Error('synthetic connection unavailable');
    return {slotMs: scheduledAtMs, items: [{ruleId, ruleVersion: 1}], nextCursor: null};
  };
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(start + 600000); await f.fire();
  assert.equal(f.sends, 0);
  assert.equal(f.events.find(x => x.event === 'host_tick').reason, 'discovery_unavailable');
  connected = true; f.setTime(start + 1200000); await f.fire();
  assert.deepEqual(slots, [start + 600000, start + 1200000]);
  assert.equal(f.sends, 1); assert.equal(f.finishes.length, 1);
  assert.equal(f.events.filter(x => x.event === 'host_tick').at(-1).status, 'completed');
  await runtime.stop();
});

test('lost PUT response stays uncertain across sleep and reconnect without a second send', async () => {
  const f = fixture(), methods = []; let time = start + 600000;
  const product = {customerId: 123, nccAdId: 'nad-1', nccAdgroupId: 'grp-1', type: 'SHOPPING_PRODUCT_AD', adAttr: {bidAmt: 600, useGroupBidAmt: false}};
  const adapter = createNaverProductBidAdapter({enabled: true, apiKey: 'fixture-api', secretKey: 'fixture-secret', customerId: '123', now: () => time, verifyIntent: async () => true,
    fetcher: async (_url, options) => {
      methods.push(options.method);
      if (options.method === 'PUT') throw Error('synthetic response lost after transmission');
      return new Response(JSON.stringify(product), {status: 200, headers: {'content-type': 'application/json'}});
    },
  });
  f.deps.adapterFor = async () => adapter;
  const runtime = createAutobidServerRuntime(f.deps); runtime.start();
  f.setTime(time); await f.fire();
  assert.equal(f.finishes[0].status, 'unconfirmed');
  assert.deepEqual(methods, ['GET', 'PUT']);
  time = start + 2400001; f.setTime(time); await f.fire();
  time = start + 3000000; f.setTime(time); await f.fire();
  // The store fixture retains the original claim; reconnect does not clear it.
  assert.deepEqual(methods, ['GET', 'PUT']); assert.equal(f.finishes.length, 1);
  assert.equal(f.events.filter(x => x.event === 'host_tick').at(-1).scheduledAtMs, time);
  await runtime.stop();
});
