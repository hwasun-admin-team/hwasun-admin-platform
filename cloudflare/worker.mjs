// Cloudflare Pages Advanced Mode. Every request must pass this gate before ASSETS.
// Keep this module self-contained: the build copies it to dist/_worker.js.
const keysByIssuer = new Map();
const encoder = new TextEncoder();
const maxTokenLength = 16_384;

function decode(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Invalid encoding');
  const bytes = Uint8Array.from(atob(segment.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
  return bytes;
}

function json(segment) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(segment)));
}

export function accessConfiguration(env) {
  const domain = env.ACCESS_TEAM_DOMAIN;
  const audience = env.ACCESS_AUD;
  // Accept only a team host, never a supplied URL/path or arbitrary JWKS origin.
  if (typeof domain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(domain)) return null;
  if (typeof audience !== 'string' || !/^[a-f0-9]{64}$/.test(audience)) return null;
  return { issuer: `https://${domain}`, audience };
}

async function loadKeys(issuer, fetcher, now, stage) {
  const cached = keysByIssuer.get(issuer);
  if (cached && cached.until > now) return cached.keys;
  const response = await fetcher(`${issuer}/cdn-cgi/access/certs`, {
    // Workers supports manual/follow only; reject redirects with the status check below.
    redirect: 'manual', signal: AbortSignal.timeout(4_000), headers: { Accept: 'application/json' },
  });
  if (!response.ok || !response.body) throw new Error('Key service unavailable');
  const reader = response.body.getReader();
  let length = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 65_536) { await reader.cancel(); throw new Error('Key response too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  stage('jwks_parse');
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Array.isArray(body.keys) || body.keys.length < 1 || body.keys.length > 20) throw new Error('Invalid key set');
  const keys = body.keys.filter(key => key.kty === 'RSA' && key.use === 'sig' && (!key.alg || key.alg === 'RS256') && typeof key.kid === 'string' && typeof key.n === 'string' && typeof key.e === 'string');
  if (!keys.length) throw new Error('No signing keys');
  if (keysByIssuer.size >= 8) keysByIssuer.delete(keysByIssuer.keys().next().value);
  keysByIssuer.set(issuer, { keys, until: now + 300 });
  return keys;
}

// Results are fixed codes, never exception text or untrusted token data.
async function verifyAccessResult(token, config, { fetcher = fetch, now = Math.floor(Date.now() / 1000) } = {}) {
  if (token === null || token === undefined) return 'assertion_missing';
  if (typeof token !== 'string' || token.length > maxTokenLength) return 'token_format';
  let stage = 'verification_exception';
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 'token_format';
    stage = 'header_invalid';
    const header = json(parts[0]);
    stage = 'token_format';
    const claims = json(parts[1]);
    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 128 || header.crit) return 'header_invalid';
    if (!claims || claims.iss !== config.issuer) return 'issuer_mismatch';
    if (typeof claims.sub !== 'string' || !claims.sub) return 'subject_invalid';
    if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(config.audience)) return 'audience_mismatch';
    if (!Number.isFinite(claims.exp) || claims.exp <= now) return 'expiry_invalid';
    if (!Number.isFinite(claims.iat) || claims.iat > now + 30 || claims.exp <= claims.iat) return 'issued_at_invalid';
    if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) return 'not_before_invalid';
    stage = 'jwks_fetch';
    const keys = await loadKeys(config.issuer, fetcher, now, value => { stage = value; });
    stage = 'verification_exception';
    const jwk = keys.find(key => key.kid === header.kid);
    if (!jwk) return 'signing_key_missing';
    stage = 'key_import';
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    stage = 'signature_invalid';
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`)) || 'signature_invalid';
  } catch { return stage; }
}

export async function verifyAccessToken(token, config, options) {
  return await verifyAccessResult(token, config, options) === true;
}

function protect(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function diagnosticsActive(env) {
  const until = env.ACCESS_DIAGNOSTICS_UNTIL;
  if (env.ACCESS_DIAGNOSTICS !== 'true' || typeof until !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(until)) return false;
  const deadline = Date.parse(until);
  // Reject normalized invalid dates. Use wall-clock time, never token/test options.
  return Number.isFinite(deadline) && new Date(deadline).toISOString() === until && Date.now() < deadline;
}

export async function handleRequest(request, env, options) {
  const config = accessConfiguration(env);
  if (!config) return protect(new Response('미리보기 접근 보호 설정 전입니다. 자료는 공개되지 않습니다.', { status: 503 }));
  // Trust only the signed assertion inserted by Access, not an email header or role cookie.
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const result = await verifyAccessResult(token, config, options);
  if (result !== true) {
    // Opt in only during diagnosis. Never include request, claims or error objects.
    // A broken logger must not change the generic fail-closed response.
    if (diagnosticsActive(env)) {
      try { console.warn('access_verification_failed', result); } catch {}
    }
    return protect(new Response('Cloudflare Access 로그인이 필요합니다.', { status: 401 }));
  }
  if (!['GET', 'HEAD'].includes(request.method)) return protect(new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } }));
  if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') return protect(new Response('미리보기 파일을 준비 중입니다.', { status: 503 }));
  const headers = new Headers(request.headers);
  for (const name of ['cookie', 'authorization', 'cf-access-jwt-assertion', 'cf-access-authenticated-user-email']) headers.delete(name);
  try { return protect(await env.ASSETS.fetch(new Request(request, { headers }))); }
  catch { return protect(new Response('미리보기 파일을 불러오지 못했습니다.', { status: 503 })); }
}

export default { fetch: handleRequest };
