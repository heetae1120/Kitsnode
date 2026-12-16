import {createHash} from 'node:crypto';
import {gunzipSync, gzipSync} from 'node:zlib';
import {inspect, kst, normalize, permits} from './market-evidence.mjs';
import {model} from './market-model.mjs';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const groupKey = (d) => hash([normalize(d.keyword), d.category, d.family, d.spec, d.device]);

// The catalog and the independent rights registry are provisioned by the server operator.
// Never accept either from a public request. Keep the original inputs off the web server.
export function previewCatalog(records, sources, now) {
  if (!Array.isArray(records) || !records.length) throw Error('검수할 자료가 없습니다.');
  const entries = records.map((data) => {
    const source = sources.find((s) => s.id === data?.source);
    const {summary, preview} = inspect(data, source, now);
    return {
      terms: [data.keyword, ...data.aliases].map(normalize),
      cohort: groupKey(data),
      grant: hash(source),
      summary,
      preview,
    };
  });
  return {entries, confirmation: hash([model.version, records, entries])};
}

export function approveCatalog(records, sources, now, confirmation) {
  const checked = previewCatalog(records, sources, now);
  if (confirmation !== checked.confirmation) throw Error('파일이나 사용 권한이 변경됐습니다. 다시 검수하세요.');
  const payload = JSON.stringify(
    checked.entries.map(({terms, cohort, grant, summary}) => ({terms, cohort, grant, summary})),
  );
  if (Buffer.byteLength(payload) > 2_000_000) throw Error('2MB를 넘는 요약은 관리자 저장소에 등록하세요.');
  return gzipSync(payload).toString('base64');
}

export function catalogRows(encoded, sources, q, now) {
  const rows = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64'), {maxOutputLength: 2_000_000}).toString());
  const grants = new Set(sources.filter((s) => permits(s, now)).map(hash));
  const groups = new Map();
  for (const {terms, cohort, grant, summary} of rows) {
    if (!grants.has(grant) || summary.version !== model.version || !terms.some((term) => q.includes(term)))
      continue;
    const observed = kst(summary.observedAt),
      expiry = kst(summary.expiresAt);
    if (!(observed <= now && expiry > observed)) continue;
    const current = groups.get(cohort);
    const latest = Math.max(observed, current?.latest ?? 0);
    // Prefer the newest unexpired observation. Keep the latest time for the fallback notice.
    if (current && current.expires > now && (expiry <= now || current.observed > observed))
      current.latest = latest;
    else groups.set(cohort, {summary, observed, expires: expiry, latest});
  }
  return [...groups].map(([cohort, {summary, latest}]) => ({
    cohort,
    summary,
    latest: new Date(latest).toISOString(),
  }));
}
