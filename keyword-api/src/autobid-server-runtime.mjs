import {createAutobidCoreAssembly} from './autobid-execution-core-integration.mjs';
import {createAutobidSchedulerCore} from './autobid-scheduler-core.mjs';
import {createAutobidServerHost} from './autobid-server-host.mjs';

// One explicit server assembly, never instantiated by importing this module.
// No credentials, network, DB, service installation or live enablement occurs.
// executionStore must own the durable duplicate fence and atomic budget +
// authority checks in markSendingWithBudget. The provider adapter must still
// atomically consume the same intent immediately before its write. A boolean
// budget probe cannot replace either transaction. Operational implementations
// of these stores/transactions remain deployment prerequisites.
export function createAutobidServerRuntime({
  enabled = false, executionStore, discoveryStore, observe,
  verifyBudget, verifyFinalBidLimit, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, newId,
  pageSize = 100, maxRules = 1000, maxLatenessMs = 60000,
  read, estimate, adapterFor, verifyAuthority, verifyEstimateBasis,estimateDeviceBindingPolicy='provider_echo',
  executorFactory=createAutobidCoreAssembly,resolveProfileForClaim,readRankObservations,verifyRankObservations,
} = {}) {
  if (enabled !== true) {
    const executor = createAutobidCoreAssembly({store: executionStore});
    const host = createAutobidServerHost();
    return Object.freeze({start: host.start, stop: host.stop, status: host.status, stopRule: executor.stop});
  }
  if (!executionStore || !['claim', 'markSendingWithBudget', 'finish', 'stop'].every(k => typeof executionStore[k] === 'function') ||
      typeof verifyBudget !== 'function' || typeof verifyFinalBidLimit !== 'function' || typeof observe !== 'function'||typeof executorFactory!=='function') {
    throw new TypeError('invalid_dependencies');
  }
  // All layers require an acknowledged durable observation, including the
  // scheduler which otherwise accepts a resolved-but-unsaved observation.
  const record = async event => {
    if ((await observe(event))?.ok !== true) throw new Error('observation_unavailable');
    return {ok: true};
  };
  const store = {
    claim: x => executionStore.claim(x),
    markSending: x => executionStore.markSendingWithBudget(x),
    finish: x => executionStore.finish(x),
    stop: x => executionStore.stop(x),
  };
  const executor = executorFactory({
    enabled: true, store, read, estimate, adapterFor, verifyAuthority, verifyEstimateBasis, now,estimateDeviceBindingPolicy,
    resolveProfileForClaim,readRankObservations,verifyRankObservations,
    async verifyFinalBidLimit(context) {
      return await verifyFinalBidLimit(context) === true && await verifyBudget(context) === true;
    },
  });
  const scheduler = createAutobidSchedulerCore({
    enabled: true, store: discoveryStore, execute: executor.execute, observe: record,
    now, newId, pageSize, maxRules, maxLatenessMs,
  });
  const host = createAutobidServerHost({enabled: true, scheduler, observe: record, now, setTimer, clearTimer});
  // stop drains the host; it does not revoke already-sent requests. stopRule
  // persists an authorized rule stop through the same execution store.
  return Object.freeze({start: host.start, stop: host.stop, status: host.status, stopRule: executor.stop});
}
