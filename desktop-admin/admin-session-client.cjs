'use strict';
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
async function readDecision(response) {
  if (response?.status !== 200 || !response.body?.getReader) return null;
  const reader = response.body.getReader(); const chunks = []; let size = 0;
  try {
    for (;;) { const {done,value} = await reader.read(); if (done) break; size += value.byteLength; if (size > 2048) return null; chunks.push(value); }
    const bytes = Buffer.concat(chunks);
    return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
}
/** Main-process callback for createSupabaseAuthProvider.verifyAdminSession.
 * Both origins come from trusted deployment config, never renderer input.
 * No credentials are accepted apart from the issued session access token.
 * No default fetch: tests and the deployment explicitly choose transport.
 */
function createAdminSessionClient({enabled=false, serverOrigin, requestOrigin, transport}={}) {
  if (enabled !== true) return async () => null;
  for (const value of [serverOrigin, requestOrigin]) {
    let url; try { url = new URL(value); } catch { throw TypeError('invalid_configuration'); }
    if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) throw TypeError('invalid_configuration');
  }
  if (typeof transport !== 'function') throw TypeError('invalid_configuration');
  return async input => {
    if (!exact(input, ['actorId','sessionId','accessToken']) || !uuid(input.actorId) || !uuid(input.sessionId)
      || typeof input.accessToken !== 'string' || !/^[A-Za-z0-9._-]{1,8192}$/.test(input.accessToken)) return null;
    // Freeze the expected identity before awaiting an untrusted network result.
    const {actorId,sessionId,accessToken} = input;
    try {
      const response = await transport(`${serverOrigin}/api/admin/session`, {method:'POST',
        headers:{origin:requestOrigin, authorization:`Bearer ${accessToken}`, 'content-type':'application/json'},
        body:'{}', redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(10000)});
      const result = await readDecision(response);
      if (!exact(result, ['ok','actorId','sessionId','administratorActive','sessionActive']) || result.ok !== true
        || result.actorId !== actorId || result.sessionId !== sessionId || result.administratorActive !== true || result.sessionActive !== true) return null;
      return {ok:true,actorId,sessionId,administratorActive:true,sessionActive:true};
    } catch { return null; }
  };
}
module.exports = {createAdminSessionClient};
