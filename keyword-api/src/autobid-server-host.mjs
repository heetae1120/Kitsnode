// OS-independent timer coordinator. This module does not open a database,
// create credentials, make provider requests, or install itself as a service.
// The injected scheduler owns authorization, durable duplicate claims and the
// lateness check. It must reject late ticks: the host passes the original
// boundary and does not independently decide whether that boundary is stale.
// Sleep and long-running ticks are reported as compressed missed ranges while
// this host is running. Detection of downtime before startup requires an
// independent durable monitor, as does an original tick cancelled by stop.
// `observe` must durably commit and return {ok:true}; throwing, returning any
// other result, or losing acknowledgement halts this host. The observer itself
// cannot report its own outage.
// Disabled unless explicitly enabled.
const SLOT_MS = 600_000;
const validTime = t => Number.isSafeInteger(t) && t >= 0 && t <= Number.MAX_SAFE_INTEGER - SLOT_MS;

export function createAutobidServerHost({enabled = false, scheduler, observe, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  if (enabled !== true) return Object.freeze({start: () => false, stop: async () => {}, status: () => 'disabled'});
  if (typeof scheduler?.run !== 'function' || typeof observe !== 'function' || typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') throw new TypeError('invalid_dependencies');
  let state = 'idle', timer = null, wakeTask = null, faultTask = null, stopping = null, last = -1, generation = 0;
  const clock = () => {
    let t; try { t = now(); } catch { return null; }
    if (!validTime(t) || t < last) return null;
    last = t; return t;
  };
  const event = async data => { try { const result = await observe(data); return result?.ok === true; } catch { return false; } };
  const fault = async reason => { if (state === 'stopped') return; state = 'attention'; generation++; if (timer !== null) { clearTimer(timer); timer = null; } await event({event: 'host_attention', reason}); };
  function schedule(knownTime) {
    if (state !== 'running') return;
    const t = knownTime === undefined ? clock() : knownTime;
    if (t === null) { faultTask = fault('clock_unavailable'); return; }
    const slot = (Math.floor(t / SLOT_MS) + 1) * SLOT_MS;
    if (!validTime(slot)) { faultTask = fault('clock_unavailable'); return; }
    const token = generation;
    try { timer = setTimer(() => { if (state !== 'running' || token !== generation) return; wakeTask = wake(slot, token); void wakeTask; }, slot - t); }
    catch { faultTask = fault('timer_unavailable'); }
  }
  async function wake(slot, token) {
    if (state !== 'running' || token !== generation) return;
    timer = null;
    const t = clock();
    if (t === null) { await fault('clock_unavailable'); return; }
    // A timer may wake just before its wall-clock boundary. Keep that same
    // boundary and wait out the remainder; never run early or skip the slot.
    // clock() still rejects invalid time and actual clock reversal.
    if (t < slot) {
      try { timer = setTimer(() => { if (state !== 'running' || token !== generation) return; wakeTask = wake(slot, token); void wakeTask; }, slot - t); }
      catch { await fault('timer_unavailable'); }
      return;
    }
    let accounted = slot;
    // The scheduled boundary itself belongs to the scheduler; later passed
    // boundaries are reported without invoking the scheduler for them.
    const recordGap = async time => {
      const end = Math.floor(time / SLOT_MS) * SLOT_MS;
      if (end <= accounted) return true;
      const from = accounted + SLOT_MS;
      const ok = await event({event:'host_ticks_missed', fromScheduledAtMs:from, toScheduledAtMs:end, count:(end-from)/SLOT_MS+1});
      if (ok) accounted = end;
      return ok;
    };
    if (!await recordGap(t)) { await fault('observation_unavailable'); return; }
    if (state !== 'running' || token !== generation) return;
    // Give the scheduler the original boundary, even after sleep or a delayed
    // event loop. Never synthesize catch-up ticks after downtime.
    let done; try { done = scheduler.run({scheduledAtMs: slot}); } catch { await fault('scheduler_unavailable'); return; }
    let result; try { result = await Promise.resolve(done); } catch { if (state === 'running' && token === generation) await fault('scheduler_unavailable'); return; }
    if (state !== 'running' || token !== generation) return;
    if (!result || !['completed', 'attention', 'blocked'].includes(result.status) || typeof result.reason !== 'string') { await fault('invalid_scheduler_result'); return; }
    if (!await event({event: 'host_tick', scheduledAtMs: slot, status: result.status, reason: result.reason})) { await fault('observation_unavailable'); return; }
    while (state === 'running' && token === generation) {
      const current = clock();
      if (current === null) { await fault('clock_unavailable'); return; }
      const end = Math.floor(current / SLOT_MS) * SLOT_MS;
      if (end <= accounted) { schedule(current); return; }
      if (!await recordGap(current)) { await fault('observation_unavailable'); return; }
    }
  }
  return Object.freeze({
    start() { if (state !== 'idle') return false; state = 'running'; generation++; schedule(); return state === 'running'; },
    stop() {
      if (stopping) return stopping;
      state = 'stopped'; generation++; if (timer !== null) { clearTimer(timer); timer = null; }
      const outstanding = [wakeTask, faultTask].filter(Boolean);
      stopping = (async () => { await Promise.allSettled(outstanding); })();
      return stopping;
    },
    status() { return state; },
  });
}
