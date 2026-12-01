// OS-independent timer coordinator. This module does not open a database,
// create credentials, make provider requests, or install itself as a service.
// The injected scheduler owns authorization, durable duplicate claims and the
// lateness check. It must reject late ticks: the host passes the original
// boundary and does not independently decide whether that boundary is stale.
// Sleep, downtime or a long tick can skip multiple boundaries without one
// event per missed tick. Independently monitored durable completion records
// are required to detect gaps. Disabled unless explicitly enabled.
const SLOT_MS = 600_000;
const validTime = t => Number.isSafeInteger(t) && t >= 0 && t <= Number.MAX_SAFE_INTEGER - SLOT_MS;

export function createAutobidServerHost({enabled = false, scheduler, observe, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  if (enabled !== true) return Object.freeze({start: () => false, stop: async () => {}, status: () => 'disabled'});
  if (typeof scheduler?.run !== 'function' || typeof observe !== 'function' || typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') throw new TypeError('invalid_dependencies');
  let state = 'idle', timer = null, active = null, stopping = null, last = -1, generation = 0;
  const clock = () => {
    let t; try { t = now(); } catch { return null; }
    if (!validTime(t) || t < last) return null;
    last = t; return t;
  };
  const event = async data => { try { await observe(data); return true; } catch { return false; } };
  const fault = async reason => { if (state === 'stopped') return; state = 'attention'; generation++; if (timer !== null) { clearTimer(timer); timer = null; } await event({event: 'host_attention', reason}); };
  function schedule() {
    if (state !== 'running') return;
    const t = clock();
    if (t === null) { void fault('clock_unavailable'); return; }
    const slot = (Math.floor(t / SLOT_MS) + 1) * SLOT_MS;
    if (!validTime(slot)) { void fault('clock_unavailable'); return; }
    const token = generation;
    try { timer = setTimer(() => { void wake(slot, token); }, slot - t); }
    catch { void fault('timer_unavailable'); }
  }
  async function wake(slot, token) {
    if (state !== 'running' || token !== generation) return;
    timer = null;
    const t = clock();
    if (t === null || t < slot) { await fault('clock_unavailable'); return; }
    // Give the scheduler the original boundary, even after sleep or a delayed
    // event loop. Never synthesize catch-up ticks after downtime.
    let done; try { done = scheduler.run({scheduledAtMs: slot}); } catch { await fault('scheduler_unavailable'); return; }
    active = Promise.resolve(done);
    let result; try { result = await active; } catch { active = null; if (state === 'running' && token === generation) await fault('scheduler_unavailable'); return; }
    active = null;
    if (state !== 'running' || token !== generation) return;
    if (!result || !['completed', 'attention', 'blocked'].includes(result.status) || typeof result.reason !== 'string') { await fault('invalid_scheduler_result'); return; }
    if (!await event({event: 'host_tick', scheduledAtMs: slot, status: result.status, reason: result.reason})) { await fault('observation_unavailable'); return; }
    if (state === 'running' && token === generation) schedule();
  }
  return Object.freeze({
    start() { if (state !== 'idle') return false; state = 'running'; generation++; schedule(); return state === 'running'; },
    stop() {
      if (stopping) return stopping;
      state = 'stopped'; generation++; if (timer !== null) { clearTimer(timer); timer = null; }
      const outstanding = active;
      stopping = (async () => { if (outstanding) { try { await outstanding; } catch {} } })();
      return stopping;
    },
    status() { return state; },
  });
}
