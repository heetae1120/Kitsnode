import { createConsultationHandler } from '../../../keyword-api/api/consultations.js';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

function defaultKey(collection: string, legacy: string) {
  const raw = Deno.env.get(collection);
  if (raw) {
    try {
      const key = JSON.parse(raw)?.default;
      if (typeof key === 'string' && key) return key;
    } catch { /* legacy project */ }
  }
  return Deno.env.get(legacy);
}

const origin = 'https://heetae1120.github.io';
const env = {
  SUPABASE_URL: Deno.env.get('SUPABASE_URL'),
  SUPABASE_SERVICE_ROLE_KEY: defaultKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
  SUPABASE_ANON_KEY: defaultKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
  CONSULTATION_ADMIN_EMAILS: Deno.env.get('CONSULTATION_ADMIN_EMAILS'),
  ALLOWED_ORIGINS: origin,
};
const handle = createConsultationHandler();

// Public form submissions require explicit consent. Listing always verifies
// the caller and the server-side admin allowlist in the shared handler.
Deno.serve(async request => {
  const fromSite = request.headers.get('origin') === origin;
  const fail = (status: number, error: string) => Response.json({error}, {
    status, headers: {
      'Cache-Control':'no-store', Vary:'Origin',
      ...(fromSite ? {'Access-Control-Allow-Origin':origin} : {}),
    },
  });
  if (request.method === 'POST' && !fromSite) return fail(403, '공식 사이트에서 신청해 주세요.');
  if (Number(request.headers.get('content-length')) > 20000) return fail(413, '입력 내용이 너무 깁니다.');
  const client = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  try {
    return await handle(request, env, client);
  } catch {
    return fail(502, '접수 여부를 확인하지 못했습니다. 다시 보내기 전에 접수 여부를 문의해 주세요.');
  }
});
