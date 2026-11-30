// Pure evaluator for an independent monitor. It neither sends alerts nor starts ticks.
export function evaluateCronHealth(snapshot, { nowMs, maxSnapshotAgeMs, tickDeadlineMs } = {}) {
  const invalid = () => ({ status: 'attention', reasons: ['observation_unavailable'] });
  if (![nowMs, maxSnapshotAgeMs, tickDeadlineMs].every(Number.isSafeInteger) || nowMs < 0 || maxSnapshotAgeMs <= 0 || tickDeadlineMs <= 0 || !snapshot || typeof snapshot !== 'object') return invalid();
  const observed = typeof snapshot.observedAt === 'string' ? Date.parse(snapshot.observedAt) : NaN;
  const started = snapshot.lastStartedAt === null ? null : typeof snapshot.lastStartedAt === 'string' ? Date.parse(snapshot.lastStartedAt) : NaN;
  if (!Number.isFinite(observed) || observed > nowMs || nowMs - observed > maxSnapshotAgeMs || (started !== null && (!Number.isFinite(started) || started > observed)) || typeof snapshot.stale !== 'boolean' || !Number.isSafeInteger(snapshot.unfinished) || snapshot.unfinished < 0 || !Number.isSafeInteger(snapshot.failures24h) || snapshot.failures24h < 0) return invalid();
  const reasons = [];
  if (snapshot.stale || started === null || nowMs - started > tickDeadlineMs) reasons.push('missing_ticks');
  if (snapshot.unfinished > 0) reasons.push('unfinished_ticks');
  if (snapshot.failures24h > 0) reasons.push('execution_failures');
  return { status: reasons.length ? 'attention' : 'healthy', reasons };
}
