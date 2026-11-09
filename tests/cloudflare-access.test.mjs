import test from 'node:test';
import assert from 'node:assert/strict';
import { accessConfiguration, handleRequest, verifyAccessToken } from '../cloudflare/worker.mjs';

const now = Math.floor(Date.now() / 1000);
const audience = 'a'.repeat(64);
const env = { ACCESS_TEAM_DOMAIN: 'preview-test.cloudflareaccess.com', ACCESS_AUD: audience };
const config = accessConfiguration(env);
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'test-only', use: 'sig', alg: 'RS256' };
let fetchCount = 0;
const fetcher = async (url, options) => {
  fetchCount++;
  assert.equal(url, `${config.issuer}/cdn-cgi/access/certs`);
  assert.equal(options.redirect, 'error');
  return Response.json({ keys: [jwk] });
};
const options = { fetcher, now };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(changes = {}, header = {}) {
  const first = encode({ alg: 'RS256', kid: jwk.kid, ...header });
  const second = encode({ iss: config.issuer, aud: [audience], sub: 'synthetic-test-subject', iat: now - 10, exp: now + 300, ...changes });
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${first}.${second}`));
  return `${first}.${second}.${Buffer.from(signature).toString('base64url')}`;
}

test('설정 누락·잘못된 JWKS 호스트·audience는 차단한다', async () => {
  for (const settings of [{}, { ...env, ACCESS_AUD: '' }, { ...env, ACCESS_TEAM_DOMAIN: 'https://preview-test.cloudflareaccess.com' }, { ...env, ACCESS_TEAM_DOMAIN: 'preview-test.cloudflareaccess.com.evil.test' }, { ...env, ACCESS_TEAM_DOMAIN: '../private' }]) {
    assert.equal(accessConfiguration(settings), null);
    const response = await handleRequest(new Request('https://preview.test/'), { ...settings, ASSETS: { fetch() { assert.fail('assets must not run'); } } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
});

test('미인증 직접 자산·문서 편집기·숨김 경로도 하나도 제공하지 않는다', async () => {
  for (const path of ['/', '/index.html', '/assets/app.js', '/assets/style.css', '/document-editor/assets/rhwp.wasm', '/document-editor/', '/_worker.js', '/_routes.json', '/robots.txt', '/.env', '/not-found']) {
    const request = new Request(`https://preview.test${path}`, { headers: { 'cf-access-authenticated-user-email': 'fake@example.test', cookie: 'role=admin; CF_Authorization=fake' } });
    const response = await handleRequest(request, { ...env, ASSETS: { fetch() { assert.fail('unauthorized assets access'); } } }, options);
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  }
});

test('정상 서명·발급자·대상·기한을 검증하고 키를 캐시한다', async () => {
  assert.equal(await verifyAccessToken(await token(), config, options), true);
  assert.equal(await verifyAccessToken(await token({ aud: audience }), config, options), true);
  assert.equal(fetchCount, 1);
});

test('위조·만료·다른 앱·다른 발급자·미래 토큰을 모두 거절한다', async () => {
  for (const changes of [{ aud: ['b'.repeat(64)] }, { iss: 'https://attacker.cloudflareaccess.com' }, { exp: now }, { exp: 'future' }, { nbf: now + 1 }, { iat: now + 60 }, { sub: '' }]) assert.equal(await verifyAccessToken(await token(changes), config, options), false);
  for (const header of [{ alg: 'none' }, { alg: 'HS256' }, { kid: 'unknown' }, { crit: ['custom'] }]) assert.equal(await verifyAccessToken(await token({}, header), config, options), false);
  const signed = await token();
  const [head, body, signature] = signed.split('.');
  assert.equal(await verifyAccessToken(`${head}.${encode({ ...JSON.parse(Buffer.from(body, 'base64url')), sub: 'tampered' })}.${signature}`, config, options), false);
  for (const invalid of [null, '', 'a.b.c', signed + '.extra', 'x'.repeat(20_000)]) assert.equal(await verifyAccessToken(invalid, config, options), false);
});

test('검증한 사용자에게만 자산을 전달하고 신원·세션 헤더를 제거한다', async () => {
  let calls = 0;
  const request = new Request('https://preview.test/document-editor/assets/app.js', { headers: { 'Cf-Access-Jwt-Assertion': await token(), cookie: 'secret', authorization: 'Bearer secret', 'cf-access-authenticated-user-email': 'synthetic@example.test' } });
  const response = await handleRequest(request, { ...env, ASSETS: { fetch(assetRequest) {
    calls++;
    for (const header of ['cookie', 'authorization', 'cf-access-jwt-assertion', 'cf-access-authenticated-user-email']) assert.equal(assetRequest.headers.get(header), null);
    return new Response('test asset', { headers: { 'cache-control': 'public, max-age=86400' } });
  } } }, options);
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'test asset');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('인증했어도 쓰기 메서드·자산 장애는 fail closed', async () => {
  const headers = { 'Cf-Access-Jwt-Assertion': await token() };
  const blocked = await handleRequest(new Request('https://preview.test/', { method: 'POST', headers }), { ...env, ASSETS: { fetch() { assert.fail(); } } }, options);
  assert.equal(blocked.status, 405);
  const failed = await handleRequest(new Request('https://preview.test/', { headers }), { ...env, ASSETS: { fetch() { throw new Error('unavailable'); } } }, options);
  assert.equal(failed.status, 503);
});

test('키 서버 오류·리디렉션·과대 응답을 인증 성공으로 처리하지 않는다', async () => {
  const unavailableConfig = { ...config, issuer: 'https://unavailable.cloudflareaccess.com' };
  const signed = await token({ iss: unavailableConfig.issuer });
  for (const fetcher of [async () => { throw new Error('offline'); }, async () => new Response('oops', { status: 503 }), async () => new Response('x'.repeat(70_000)), async () => Response.json({ keys: [] })]) {
    assert.equal(await verifyAccessToken(signed, unavailableConfig, { now, fetcher }), false);
  }
});
