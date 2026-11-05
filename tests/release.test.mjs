import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReleaseError, validateSettings, validateProject, validateDeployment, validateMarker, check, setup, preflight, prepare, latest, verify, rollback, hashAssets } from '../scripts/release.mjs';

const config = { repository: 'hwasun-admin-team/hwasun-admin-platform', branch: 'release/production', supabaseProjectRef: 'gbqmrsyjxdoyusfcjlna', staticDirectory: 'dist', wranglerVersion: '4.157.0' };
const sha = 'a'.repeat(40), previousSha = 'b'.repeat(40), assetHash = 'c'.repeat(64);
const currentId = '11111111-1111-4111-8111-111111111111', previousId = '22222222-2222-4222-8222-222222222222';
const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_PAGES_PROJECT: 'hwasun-development', CLOUDFLARE_API_TOKEN: 'TEST_ONLY_TOKEN_MUST_NOT_LEAK', VITE_SUPABASE_URL: 'https://gbqmrsyjxdoyusfcjlna.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_TEST_ONLY_PUBLIC_KEY', GITHUB_REPOSITORY: config.repository, GITHUB_REF: 'refs/heads/release/production', GITHUB_SHA: sha, GITHUB_TOKEN: 'TEST_ONLY_GITHUB_TOKEN' };
const url = `https://${env.CLOUDFLARE_PAGES_PROJECT}.pages.dev`;
const base = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${env.CLOUDFLARE_PAGES_PROJECT}`;
const marker = (commitSha = sha) => ({ schemaVersion: 1, repository: config.repository, commitSha, supabaseProjectRef: config.supabaseProjectRef, assetHash });
const deployment = (id = currentId, commitSha = sha) => ({ id, environment: 'production', latest_stage: { name: 'deploy', status: 'success' }, deployment_trigger: { metadata: { branch: config.branch, commit_hash: commitSha } }, url: `https://${id.slice(0, 8)}.${env.CLOUDFLARE_PAGES_PROJECT}.pages.dev` });
const project = (canonical = deployment(previousId, previousSha)) => ({ name: env.CLOUDFLARE_PAGES_PROJECT, production_branch: config.branch, source: null, subdomain: `${env.CLOUDFLARE_PAGES_PROJECT}.pages.dev`, canonical_deployment: canonical });
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const apiResponse = data => response({ success: true, result: data });
async function fixture(t, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hwasun-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'config/deployment.json'), JSON.stringify(config));
  return { root, env: { ...env }, attempts: 1, wait: async () => {}, now: () => '2026-11-05T00:00:00.000Z', ...overrides };
}
const buildFixture = async ctx => { await mkdir(join(ctx.root, 'dist'), { recursive: true }); await writeFile(join(ctx.root, 'dist/index.html'), '<h1>TEST_ONLY</h1>'); await writeFile(join(ctx.root, 'dist/app.js'), `const url=${JSON.stringify(ctx.env.VITE_SUPABASE_URL)};const publicKey=${JSON.stringify(ctx.env.VITE_SUPABASE_PUBLISHABLE_KEY)};`); };
const saveBefore = async (ctx, value = project()) => { await mkdir(join(ctx.root, '.release'), { recursive: true }); await writeFile(join(ctx.root, '.release/before.json'), JSON.stringify({ schemaVersion: 1, accountId: env.CLOUDFLARE_ACCOUNT_ID, projectName: env.CLOUDFLARE_PAGES_PROJECT, url, deploymentId: value.canonical_deployment?.id ?? null, commitSha: value.canonical_deployment?.deployment_trigger?.metadata?.commit_hash ?? null })); };

test('missing settings are reported together and never print submitted credential values', () => {
  assert.throws(() => validateSettings(config, {}), error => error instanceof ReleaseError && ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_PAGES_PROJECT', 'CLOUDFLARE_API_TOKEN', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'GITHUB_SHA'].every(name => error.message.includes(name)));
  const secret = 'TEST_ONLY_SUPER_SECRET';
  assert.throws(() => validateSettings(config, { ...env, VITE_SUPABASE_URL: `https://${secret}.invalid`, VITE_SUPABASE_PUBLISHABLE_KEY: `sb_secret_${secret}`, CLOUDFLARE_ACCOUNT_ID: secret }), error => !error.message.includes(secret));
});

test('approved repository, release ref, database and pinned tooling cannot be redirected', () => {
  for (const changed of [{ repository: 'other/repo' }, { supabaseProjectRef: 'other' }, { staticDirectory: '../dist' }, { wranglerVersion: 'latest' }]) assert.throws(() => validateSettings({ ...config, ...changed }, env));
  for (const changed of [{ GITHUB_REPOSITORY: 'other/repo' }, { GITHUB_REF: 'refs/heads/develop' }, { GITHUB_SHA: 'main' }, { CLOUDFLARE_PAGES_PROJECT: '../bad' }]) assert.throws(() => validateSettings(config, { ...env, ...changed }));
});

test('only publishable keys and this project’s legacy anon JWT are accepted', () => {
  const key = payload => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.TEST_ONLY_SIGNATURE`;
  assert.doesNotThrow(() => validateSettings(config, env));
  assert.doesNotThrow(() => validateSettings(config, { ...env, VITE_SUPABASE_PUBLISHABLE_KEY: key({ role: 'anon', ref: config.supabaseProjectRef }) }));
  for (const payload of [{ role: 'service_role', ref: config.supabaseProjectRef }, { role: 'anon', ref: 'other' }, { role: 'anon' }]) assert.throws(() => validateSettings(config, { ...env, VITE_SUPABASE_PUBLISHABLE_KEY: key(payload) }));
});

test('a second Git publisher and foreign project hosts are refused', () => {
  const cfg = validateSettings(config, env);
  assert.equal(validateProject(project(), cfg), url);
  for (const changed of [{ source: { type: 'github' } }, { subdomain: 'elsewhere.pages.dev' }, { subdomain: `${env.CLOUDFLARE_PAGES_PROJECT}.pages.dev.evil.invalid` }, { production_branch: 'main' }]) assert.throws(() => validateProject({ ...project(), ...changed }, cfg));
  assert.throws(() => validateDeployment({ ...deployment(), url: 'https://attacker.invalid' }, cfg));
});

test('preflight checks the fixed API and public auth settings, writing no credentials', async t => {
  const calls = [], ctx = await fixture(t, { fetcher: async (request, options) => { calls.push({ request, options }); return request === base ? apiResponse(project()) : response({ external: {} }); } });
  const result = await preflight(ctx);
  assert.equal(result.previousDeploymentId, previousId);
  assert.deepEqual(calls.map(call => call.request), [base, `${env.VITE_SUPABASE_URL}/auth/v1/settings`]);
  assert.ok(calls.every(call => call.options.redirect === 'error'));
  const saved = await readFile(join(ctx.root, '.release/before.json'), 'utf8');
  assert.ok(!saved.includes(env.CLOUDFLARE_API_TOKEN) && !saved.includes(env.VITE_SUPABASE_PUBLISHABLE_KEY));
});

test('rollback preflight does not need database keys or contact the database', async t => {
  const ctx = await fixture(t); delete ctx.env.VITE_SUPABASE_URL; delete ctx.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  ctx.env.RELEASE_OPERATION = 'rollback';
  ctx.fetcher = async request => { assert.equal(request, base); return apiResponse(project()); };
  await preflight(ctx);
});

test('prepare builds once and binds ordered artifact hashes to the exact source and database', async t => {
  let builds = 0;
  const ctx = await fixture(t, { build: async options => { builds++; await buildFixture(options); } });
  const result = await prepare(ctx), saved = JSON.parse(await readFile(join(ctx.root, '.release/manifest.json'), 'utf8'));
  assert.equal(builds, 1); assert.equal(result.commitSha, sha); assert.equal(result.supabaseProjectRef, config.supabaseProjectRef);
  assert.deepEqual(saved.files.map(file => file.path), ['app.js', 'index.html']);
  assert.equal((await hashAssets(join(ctx.root, 'dist'))).assetHash, result.assetHash);
  await writeFile(join(ctx.root, 'dist/app.js'), 'changed');
  assert.notEqual((await hashAssets(join(ctx.root, 'dist'))).assetHash, result.assetHash);
});

test('static packaging rejects Worker files, credentials and symlinks', async t => {
  const ctx = await fixture(t); await buildFixture(ctx);
  for (const name of ['_worker.js', '.env', 'private.key']) { await writeFile(join(ctx.root, 'dist', name), 'TEST_ONLY'); await assert.rejects(hashAssets(join(ctx.root, 'dist')), ReleaseError); await rm(join(ctx.root, 'dist', name)); }
  await symlink(join(ctx.root, 'config/deployment.json'), join(ctx.root, 'dist/link'));
  await assert.rejects(hashAssets(join(ctx.root, 'dist')), ReleaseError);
});

test('stale release head aborts without following redirects or revealing GitHub credentials', async t => {
  const ctx = await fixture(t, { fetcher: async (request, options) => { assert.equal(request, `https://api.github.com/repos/${config.repository}/git/ref/heads/release/production`); assert.equal(options.redirect, 'error'); return response({ object: { sha: previousSha } }); } });
  await assert.rejects(latest(ctx), /stale/);
  ctx.env.GITHUB_SHA = previousSha;
  assert.equal((await latest(ctx)).commitSha, previousSha);
});

test('verify requires canonical production commit and marker hash, then records before/after', async t => {
  const ctx = await fixture(t, { build: buildFixture });
  const expected = await prepare(ctx); let active = project();
  ctx.fetcher = async request => request === base ? apiResponse(active) : request.endsWith('/auth/v1/settings') ? response({}) : request === `${url}/release.json` ? response(expected) : apiResponse(deployment());
  await preflight(ctx); active = project(deployment());
  const result = await verify(ctx);
  assert.equal(result.beforeDeploymentId, previousId); assert.equal(result.afterDeploymentId, currentId); assert.equal(result.sourceSha, sha);
  assert.deepEqual(JSON.parse(await readFile(join(ctx.root, '.release/result.json'), 'utf8')), result);
});

test('a production marker mismatch is not reported as a successful deployment', async t => {
  const ctx = await fixture(t, { build: buildFixture }); await prepare(ctx);
  ctx.fetcher = async request => request === base ? apiResponse(project(deployment())) : request.endsWith('/auth/v1/settings') ? response({}) : request === `${url}/release.json` ? response(marker(previousSha)) : apiResponse(deployment());
  await preflight(ctx);
  await assert.rejects(verify(ctx), /marker.*does not match/);
  await assert.rejects(readFile(join(ctx.root, '.release/result.json')), { code: 'ENOENT' });
});

test('preview, failed and unrelated rollback targets never reach the POST operation', async t => {
  const ctx = await fixture(t); ctx.env.ROLLBACK_DEPLOYMENT_ID = previousId; let posts = 0;
  await saveBefore(ctx);
  for (const changed of [{ environment: 'preview' }, { latest_stage: { status: 'failure' } }, { url: 'https://other.pages.dev' }, { deployment_trigger: { metadata: { branch: 'develop', commit_hash: previousSha } } }]) {
    ctx.fetcher = async (request, options) => { if (options.method === 'POST') posts++; return request === base ? apiResponse(project()) : apiResponse({ ...deployment(previousId, previousSha), ...changed }); };
    await assert.rejects(rollback(ctx), ReleaseError);
  }
  assert.equal(posts, 0);
});

test('rollback validates immutable provenance and actual production marker without database keys', async t => {
  const ctx = await fixture(t); ctx.env.ROLLBACK_DEPLOYMENT_ID = previousId;
  delete ctx.env.VITE_SUPABASE_URL; delete ctx.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const target = deployment(previousId, previousSha); let active = project(deployment()), posts = 0;
  await saveBefore(ctx, active);
  ctx.fetcher = async (request, options) => {
    if (request === base) return apiResponse(active);
    if (request === `${base}/deployments/${previousId}`) return apiResponse(target);
    if (request === `${target.url}/release.json` || request === `${url}/release.json`) return response(marker(previousSha));
    if (request.includes('api.github.com')) return response({ object: { sha } });
    if (request === `${base}/deployments/${previousId}/rollback`) { assert.equal(options.method, 'POST'); posts++; active = project(target); return apiResponse(target); }
    throw Error('unexpected mock request');
  };
  const result = await rollback(ctx);
  assert.equal(posts, 1); assert.equal(result.action, 'rollback'); assert.equal(result.beforeDeploymentId, currentId); assert.equal(result.afterDeploymentId, previousId); assert.equal(result.sourceSha, previousSha);
});

test('rollback rejects another database project in its marker before mutating production', async t => {
  const ctx = await fixture(t); ctx.env.ROLLBACK_DEPLOYMENT_ID = previousId; let posts = 0;
  await saveBefore(ctx);
  ctx.fetcher = async (request, options) => { if (options.method === 'POST') posts++; return request === base ? apiResponse(project()) : request.endsWith('/release.json') ? response({ ...marker(previousSha), supabaseProjectRef: 'other' }) : apiResponse(deployment(previousId, previousSha)); };
  await assert.rejects(rollback(ctx), /database project/); assert.equal(posts, 0);
  assert.throws(() => validateMarker({ ...marker(), assetHash: 'bad' }, validateSettings(config, env)));
});

test('network and provider errors do not echo provider messages containing credentials', async t => {
  const ctx = await fixture(t, { fetcher: async () => response({ errors: [{ message: env.CLOUDFLARE_API_TOKEN }] }, 403) });
  await assert.rejects(preflight(ctx), error => error.message.includes('HTTP 403') && !error.message.includes(env.CLOUDFLARE_API_TOKEN));
  ctx.fetcher = async () => { throw Error(env.CLOUDFLARE_API_TOKEN); };
  await assert.rejects(preflight(ctx), error => !error.message.includes(env.CLOUDFLARE_API_TOKEN));
});

test('setup creates a Direct Upload project only after a genuine 404 and current release check', async t => {
  const requests = [], ctx = await fixture(t, { fetcher: async (request, options) => {
    requests.push({ request, method: options.method ?? 'GET', body: options.body });
    if (request.includes('api.github.com')) return response({ object: { sha } });
    if (request === base) return response({ success: false }, 404);
    assert.equal(request, base.slice(0, base.lastIndexOf('/')));
    assert.deepEqual(JSON.parse(options.body), { name: env.CLOUDFLARE_PAGES_PROJECT, production_branch: config.branch });
    return apiResponse(project(null));
  } });
  const result = await setup(ctx);
  assert.equal(result.status, 'created');
  assert.deepEqual(requests.map(request => request.method), ['GET', 'GET', 'POST']);
});

test('setup reuses matching projects and refuses a competing Git publisher without mutation', async t => {
  const ctx = await fixture(t); let posts = 0, value = project();
  ctx.fetcher = async (request, options) => { if (options.method === 'POST') posts++; return request.includes('api.github.com') ? response({ object: { sha } }) : apiResponse(value); };
  assert.equal((await setup(ctx)).status, 'reused');
  value = { ...project(), source: { type: 'github' } };
  await assert.rejects(setup(ctx), /Direct Upload/);
  assert.equal(posts, 0);
});

test('setup does not create after permission errors, stale source or missing settings', async t => {
  const ctx = await fixture(t); let calls = 0;
  ctx.fetcher = async (request, options) => { calls++; assert.notEqual(options.method, 'POST'); return request.includes('api.github.com') ? response({ object: { sha } }) : response({}, 403); };
  await assert.rejects(setup(ctx), /HTTP 403/);
  delete ctx.env.CLOUDFLARE_ACCOUNT_ID; delete ctx.env.VITE_SUPABASE_URL;
  const before = calls;
  await assert.rejects(setup(ctx), error => error.message.includes('CLOUDFLARE_ACCOUNT_ID') && error.message.includes('VITE_SUPABASE_URL'));
  assert.equal(calls, before);
});

test('latest refuses a manual production publication made during release validation', async t => {
  const ctx = await fixture(t); await saveBefore(ctx);
  let active = project();
  ctx.fetcher = async request => request.includes('api.github.com') ? response({ object: { sha } }) : apiResponse(active);
  assert.equal((await latest(ctx)).status, 'current');
  active = project(deployment());
  await assert.rejects(latest(ctx), /Production changed after preflight/);
  const saved = JSON.parse(await readFile(join(ctx.root, '.release/before.json'), 'utf8'));
  assert.equal(saved.deploymentId, previousId);
});

test('prepare refuses blank-configuration builds before creating a release marker or manifest', async t => {
  for (const missing of ['url', 'publicKey']) {
    const ctx = await fixture(t, { build: async options => {
      await buildFixture(options);
      await writeFile(join(options.root, 'dist/app.js'), missing === 'url' ? `const publicKey=${JSON.stringify(env.VITE_SUPABASE_PUBLISHABLE_KEY)}` : `const url=${JSON.stringify(env.VITE_SUPABASE_URL)}`);
    } });
    await assert.rejects(prepare(ctx), error => error.message.includes('configuration-free test build') && !error.message.includes(env.VITE_SUPABASE_PUBLISHABLE_KEY));
    await assert.rejects(readFile(join(ctx.root, 'dist/release.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(ctx.root, '.release/manifest.json')), { code: 'ENOENT' });
  }
});

test('rollback rechecks the original preflight snapshot immediately before POST', async t => {
  const ctx = await fixture(t); ctx.env.ROLLBACK_DEPLOYMENT_ID = previousId;
  const initial = project(deployment()), target = deployment(previousId, previousSha);
  await saveBefore(ctx, initial);
  let projectReads = 0, posts = 0;
  ctx.fetcher = async (request, options) => {
    if (options.method === 'POST') { posts++; return apiResponse(target); }
    if (request === base) { projectReads++; return apiResponse(projectReads === 1 ? initial : project(deployment('33333333-3333-4333-8333-333333333333', 'd'.repeat(40)))); }
    if (request === `${base}/deployments/${previousId}`) return apiResponse(target);
    if (request === `${target.url}/release.json`) return response(marker(previousSha));
    if (request.includes('api.github.com')) return response({ object: { sha } });
    throw Error('unexpected mock request');
  };
  await assert.rejects(rollback(ctx), /Production changed after preflight/);
  assert.equal(projectReads, 2); assert.equal(posts, 0);
  assert.equal(JSON.parse(await readFile(join(ctx.root, '.release/before.json'), 'utf8')).deploymentId, currentId);
});
