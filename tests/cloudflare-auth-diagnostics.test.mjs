import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../cloudflare/worker.mjs';

const now = 1_800_000_000;
const audience = 'a'.repeat(64);
const marker = 'synthetic-private-marker';
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: marker, use: 'sig', alg: 'RS256' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
let sequence = 0;
async function fixture(changes = {}, header = {}) {
  const env = { ACCESS_TEAM_DOMAIN: `diagnostic-${sequence++}.cloudflareaccess.com`, ACCESS_AUD: audience, ACCESS_DIAGNOSTICS: 'true', ACCESS_DIAGNOSTICS_UNTIL: new Date((now + 60) * 1000).toISOString(), ASSETS: { fetch: request => {
    for (const name of ['cookie', 'authorization', 'cf-access-jwt-assertion', 'cf-access-authenticated-user-email']) assert.equal(request.headers.get(name), null);
    return new Response('asset');
  } } };
  const first = encode({ alg: 'RS256', kid: jwk.kid, ...header });
  const second = encode({ iss: `https://${env.ACCESS_TEAM_DOMAIN}`, aud: audience, sub: marker, email: `${marker}@example.test`, iat: now - 10, exp: now + 300, ...changes });
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${first}.${second}`));
  return { env, token: `${first}.${second}.${Buffer.from(signature).toString('base64url')}` };
}
async function run(f, fetcher = async () => Response.json({ keys: [jwk] }), logger, wallClock = now * 1000) {
  const logs = [];
  const original = console.warn;
  const originalNow = Date.now;
  Date.now = () => wallClock;
  console.warn = logger ?? ((...args) => logs.push(args));
  try {
    const headers = { cookie: `CF_Authorization=${marker}`, authorization: `Bearer ${marker}`, 'cf-access-authenticated-user-email': `${marker}@example.test` };
    if (f.token !== null) headers['Cf-Access-Jwt-Assertion'] = f.token;
    const response = await handleRequest(new Request(`https://preview.test/private?secret=${marker}`, { headers }), f.env, { now, fetcher });
    return { response, logs };
  } finally { console.warn = original; Date.now = originalNow; }
}
async function denied(f, expected, fetcher) {
  f.env.ASSETS = { fetch() { assert.fail('unauthorized asset fetch'); } };
  const { response, logs } = await run(f, fetcher);
  assert.equal(response.status, 401);
  assert.equal(await response.text(), 'Cloudflare Access 로그인이 필요합니다.');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.deepEqual(logs, [['access_verification_failed', expected]]);
  assert.equal(JSON.stringify(logs).includes(marker), false);
  assert.equal(JSON.stringify([...response.headers]).includes(expected), false);
}

test('all claim and token failure diagnostics are fixed codes and retain the generic denial', async () => {
  for (const [changes, header, code] of [
    [{}, { alg: 'none' }, 'header_invalid'],
    [{ iss: marker }, {}, 'issuer_mismatch'],
    [{ sub: '' }, {}, 'subject_invalid'],
    [{ aud: marker }, {}, 'audience_mismatch'],
    [{ exp: now }, {}, 'expiry_invalid'],
    [{ iat: now + 31 }, {}, 'issued_at_invalid'],
    [{ nbf: now + 1 }, {}, 'not_before_invalid'],
    [{}, { kid: 'unknown-synthetic-key' }, 'signing_key_missing'],
  ]) await denied(await fixture(changes, header), code);
  for (const [token, code] of [[null, 'assertion_missing'], ['', 'token_format'], ['a.b', 'token_format'], ['x'.repeat(16_385), 'token_format'], ['!.e30.AA', 'header_invalid'], ['e30.!.AA', 'token_format']]) {
    await denied({ ...await fixture(), token }, code);
  }
  const invalid = await fixture();
  invalid.token = invalid.token.split('.').slice(0, 2).join('.') + '.AA';
  await denied(invalid, 'signature_invalid');
});

test('JWKS transport, decoding, shape and key import failures never expose error content', async () => {
  for (const fetcher of [
    async () => { throw new Error(marker); },
    async () => new Response(marker, { status: 503 }),
    async () => new Response(null),
    async () => new Response('x'.repeat(65_537)),
    async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(marker)); } })),
  ]) await denied(await fixture(), 'jwks_fetch', fetcher);
  for (const fetcher of [
    async () => new Response(marker),
    async () => new Response(new Uint8Array([255])),
    async () => Response.json(null),
    async () => Response.json({ keys: [] }),
    async () => Response.json({ keys: Array(21).fill(jwk) }),
    async () => Response.json({ keys: [null] }),
    async () => Response.json({ keys: [{ kty: marker }] }),
  ]) await denied(await fixture(), 'jwks_parse', fetcher);
  await denied(await fixture(), 'key_import', async () => Response.json({ keys: [{ ...jwk, key_ops: ['sign'] }] }));
});

test('unexpected verification failure remains static and fail closed', async () => {
  const f = await fixture();
  const find = Array.prototype.find;
  let result;
  try {
    Array.prototype.find = function () { throw new Error(marker); };
    result = await run(f);
  } finally { Array.prototype.find = find; }
  assert.equal(result.response.status, 401);
  assert.deepEqual(result.logs, [['access_verification_failed', 'verification_exception']]);
});

test('logging is strictly opt-in, success/config failure are silent, logger failure cannot bypass denial', async () => {
  for (const flag of [undefined, false, true, 'false', 'TRUE', '1', '']) {
    const f = await fixture();
    f.env.ACCESS_DIAGNOSTICS = flag;
    f.token = null;
    const { response, logs } = await run(f);
    assert.equal(response.status, 401);
    assert.deepEqual(logs, []);
  }
  const valid = await run(await fixture());
  assert.equal(valid.response.status, 200);
  assert.deepEqual(valid.logs, []);
  const badConfig = await fixture();
  badConfig.env.ACCESS_AUD = '';
  const configResult = await run(badConfig);
  assert.equal(configResult.response.status, 503);
  assert.deepEqual(configResult.logs, []);
  const f = { ...await fixture(), token: null };
  const failedLogger = await run(f, undefined, () => { throw new Error(marker); });
  assert.equal(failedLogger.response.status, 401);
  assert.equal(await failedLogger.response.text(), 'Cloudflare Access 로그인이 필요합니다.');
});


test('diagnostic deadline is required, canonical UTC and strictly in the future', async () => {
  for (const until of [undefined, null, true, 1800000060000, '', 'invalid',
    '2027-02-30T00:00:00.000Z', '2027-01-15T09:00:00Z',
    '2027-01-15T09:00:00.000+00:00', ' 2027-01-15T09:00:00.000Z',
    new Date(now * 1000).toISOString(), new Date((now - 1) * 1000).toISOString()]) {
    const f = { ...await fixture(), token: null };
    f.env.ACCESS_DIAGNOSTICS_UNTIL = until;
    const { response, logs } = await run(f);
    assert.equal(response.status, 401);
    assert.equal(await response.text(), 'Cloudflare Access 로그인이 필요합니다.');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(logs, []);
  }
});

test('immutable deployment stops logging at its fixed deadline without changing auth time', async () => {
  const f = { ...await fixture(), token: null };
  const deadline = Date.parse(f.env.ACCESS_DIAGNOSTICS_UNTIL);
  const before = await run(f, undefined, undefined, deadline - 1);
  assert.deepEqual(before.logs, [['access_verification_failed', 'assertion_missing']]);
  for (const wallClock of [deadline, deadline + 1, deadline + 86_400_000]) {
    const after = await run(f, undefined, undefined, wallClock);
    assert.equal(after.response.status, 401);
    assert.deepEqual(after.logs, []);
  }
  // A valid token is still accepted using the existing verification clock.
  // Expiring diagnostics changes logging only, not authentication or ASSETS.
  const valid = await fixture();
  const after = await run(valid, undefined, undefined, deadline + 86_400_000);
  assert.equal(after.response.status, 200);
  assert.deepEqual(after.logs, []);
});
