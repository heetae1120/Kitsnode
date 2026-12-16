import {createHash, createHmac} from 'node:crypto';
import {inspect, kst, normalize, permits} from '../src/market-evidence.mjs';
import {model} from '../src/market-model.mjs';
import {catalogRows, groupKey} from '../src/reviewed-catalog.mjs';

const limit = 2_000_000;
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const receipt = (key, id, raw, source) =>
  createHmac('sha256', key)
    .update(JSON.stringify([id, raw, source, model.version]))
    .digest('hex');
// Never relax a specific request into a differently sized product or accessory.
const tags = [
  /필터/,
  /리필/,
  /본품/,
  /가열식?/,
  /초음파/,
  /기화식?/,
  /대용량/,
  /미니/,
  /소형/,
  /휴대용/,
  /액세서리/,
  /무선/,
  /유선/,
];
const capacity = (v) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(',', '')
    .match(/(?:^|[^0-9.])(\d+(?:\.\d+)?)\s*(ml|l|리터)(?![a-z])/);
function volume(v) {
  const size = capacity(v);
  return size ? Number(size[1]) * (size[2] === 'ml' ? 1 : 1000) : null;
}

export function selectSample(rows, query, choice, device, now) {
  const q = normalize(query);
  const candidates = rows.filter(({summary: s}) => {
    if (s.version !== model.version || kst(s.observedAt) > now) return false;
    const label = normalize(s.keyword + s.family + s.spec);
    if (tags.some((tag) => tag.test(q) && !tag.test(label))) return false;
    const requested = volume(query);
    if (requested !== null && requested !== volume([s.keyword, s.family, s.spec].join(' '))) return false;
    if (!/필터|리필|액세서리/.test(q) && /필터|리필|액세서리/.test(label)) return false;
    return true;
  });
  const valid = candidates.filter((r) => kst(r.summary.expiresAt) > now);
  if (!valid.length) return {status: candidates.length ? 'expired' : 'missing'};
  const exact = valid.filter((r) => normalize(r.summary.keyword) === q);
  const pool = exact.length ? exact : valid;
  const variants = new Map();
  for (const row of pool) {
    const s = row.summary;
    const variant = JSON.stringify([s.category, s.family, s.spec, s.keyword]);
    if (!variants.has(variant) || s.device === device) variants.set(variant, row);
  }
  const matches = [...variants.values()];
  const specific = matches.filter((r) => q.includes(normalize(r.summary.spec)));
  const options = specific.length ? specific : matches;
  const selected = options.length === 1 ? options[0] : options.find((r) => r.cohort === choice);
  const choices = options.map(({cohort, summary: s}) => ({
    id: cohort,
    label: [s.keyword, s.category, s.family, s.spec, s.device === 'pc' ? 'PC' : '모바일'].join(' · '),
  }));
  if (!selected) return {status: 'choose', choices};
  const {summary, latest, cohort} = selected;
  return {
    status: 'ready',
    sample: summary,
    previous: Date.parse(latest) > kst(summary.observedAt),
    choice: cohort,
    choices,
  };
}

export function createMarketHandler({fetcher = fetch, clock = Date.now} = {}) {
  /** @param {Request} req @param {Record<string,string|undefined>} env */
  return async function handle(req, env = process.env) {
    const origin = req.headers.get('origin');
    const allowed = (env.ALLOWED_ORIGINS || 'https://heetae1120.github.io').split(',').map((s) => s.trim());
    const headers = {'Cache-Control': 'no-store', Vary: 'Origin'};
    const json = (data, status = 200) => Response.json(data, {status, headers});
    if (origin && !allowed.includes(origin)) return json({error: '허용되지 않은 사이트입니다.'}, 403);
    if (origin) headers['Access-Control-Allow-Origin'] = origin;
    if (req.method === 'OPTIONS')
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    if (!['GET', 'POST'].includes(req.method)) return json({}, 405);
    const params = new URL(req.url).searchParams;
    const admin = req.method === 'POST' || params.has('original');
    const base = env.SUPABASE_URL?.replace(/\/$/, '');
    const service = env.SUPABASE_SERVICE_ROLE_KEY;
    const anon = env.SUPABASE_ANON_KEY;
    const now = clock();
    const unlinked = () =>
      admin
        ? json({error: '서버에 권한 확인된 공급처와 저장소를 먼저 설정하세요.'}, 503)
        : json({status: 'unlinked'});
    const connected = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base) && !!service && !!anon;
    try {
      const sources = JSON.parse(env.STARTER_MARKET_SOURCES || '[]');
      const active = sources.filter((s) => permits(s, now));
      const catalog = !base && !service && !anon && !admin && env.STARTER_MARKET_CATALOG;
      if (!active.length || (!connected && !catalog)) return unlinked();
      const rest = async (path, data) =>
        fetcher(base + '/rest/v1/' + path, {
          method: data ? 'POST' : 'GET',
          body: data ? JSON.stringify(data) : undefined,
          signal: AbortSignal.timeout(8000),
          headers: {
            apikey: service,
            Authorization: 'Bearer ' + service,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          },
        });
      if (!admin) {
        const query = params.get('keyword') || '';
        const q = normalize(query);
        if (!q || q.length > 120) return json({status: 'missing'});
        if (catalog) {
          const rows = catalogRows(catalog, active, q, now);
          return json(selectSample(rows, query, params.get('choice'), params.get('device'), now));
        }
        const response = await rest('rpc/starter_lookup', {q, grants_allowed: active.map(hash)});
        if (!response.ok) throw Error();
        return json(selectSample(await response.json(), query, params.get('choice'), params.get('device'), now));
      }
      const token = req.headers.get('authorization') || '';
      if (!/^Bearer \S+$/.test(token)) return json({error: '관리자 로그인이 필요합니다.'}, 401);
      const auth = await fetcher(base + '/auth/v1/user', {
        headers: {apikey: anon, Authorization: token},
        signal: AbortSignal.timeout(8000),
      });
      if (!auth.ok) return json({error: '관리자 세션이 만료되었습니다.'}, 401);
      const user = await auth.json();
      const admins = (env.CONSULTATION_ADMIN_EMAILS || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!user.id || !user.email_confirmed_at || !admins.includes(String(user.email || '').toLowerCase()))
        return json({error: '관리자만 자료를 검수할 수 있습니다.'}, 403);
      if (req.method === 'GET') {
        const id = params.get('original');
        if (!/^[0-9a-f-]{36}$/i.test(id)) return json({}, 400);
        const response = await rest('starter_market?id=eq.' + id + '&select=original,grant_hash');
        if (!response.ok) throw Error();
        const [row] = await response.json();
        return row && active.some((s) => hash(s) === row.grant_hash) ? json(row.original) : json({}, 404);
      }
      if (!req.headers.get('content-type')?.includes('application/json')) return json({}, 415);
      const text = await req.text();
      if (Buffer.byteLength(text) > limit) return json({error: '자료 용량을 확인하세요.'}, 413);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return json({error: '올바른 JSON 파일이 필요합니다.'}, 400);
      }
      const data = body?.data;
      const source = active.find((s) => s.id === data?.source);
      if (!source) return unlinked();
      let checked;
      try {
        checked = inspect(data, source, now);
      } catch (e) {
        return json({error: e.message}, 422);
      }
      const {summary, preview} = checked;
      const digest = receipt(service, user.id, data, source);
      if (body.action === 'preview') return json({digest, preview, summary});
      if (body.action !== 'approve' || body.digest !== digest)
        return json({error: '자료가 변경되었습니다. 다시 검수하세요.'}, 409);
      const saved = await rest('starter_market?select=id', {
        approved_by: user.id,
        source: source.id,
        grant_hash: hash(source),
        terms: [data.keyword, ...data.aliases].map(normalize),
        cohort: groupKey(data),
        device: data.device,
        observed_at: data.observedAt,
        expires_at: data.expiresAt,
        version: data.version,
        original: data,
        summary,
      });
      if (saved.status === 409) return json({error: '이미 승인한 표본입니다. 수정본의 버전을 변경하세요.'}, 409);
      if (!saved.ok) throw Error();
      const [row] = await saved.json();
      return json({id: row.id, choice: groupKey(data)}, 201);
    } catch {
      return json({status: 'error', error: '자료 요청에 실패했습니다. 서버 설정과 연결을 확인하세요.'}, 502);
    }
  };
}

const handler = createMarketHandler();
export default async function route(req, res) {
  try {
    let body;
    if (req.method === 'POST') {
      if (req.body !== undefined)
        body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
      else {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > limit) {
            res.writeHead(413);
            res.end();
            return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
    }
    const response = await handler(
      new Request(new URL(req.url, 'https://localhost'), {method: req.method, headers: req.headers, body}),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch {
    res.writeHead(502);
    res.end();
  }
}
