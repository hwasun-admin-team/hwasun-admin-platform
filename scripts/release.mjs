import { readFile, writeFile, mkdir, readdir, lstat } from 'node:fs/promises';
import { resolve, relative, join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const APPROVED = Object.freeze({ repository: 'hwasun-admin-team/hwasun-admin-platform', branch: 'release/production', supabaseProjectRef: 'gbqmrsyjxdoyusfcjlna', staticDirectory: 'dist', wranglerVersion: '4.157.0' });
const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export class ReleaseError extends Error {
  constructor(problems) { super(problems.join('\n')); this.problems = problems; }
}
const fail = (message) => { throw new ReleaseError([message]); };
const digest = (value) => createHash('sha256').update(value).digest('hex');
const context = (options = {}) => ({ root: process.cwd(), env: process.env, fetcher: globalThis.fetch, now: () => new Date().toISOString(), wait: (ms) => new Promise(r => setTimeout(r, ms)), attempts: 6, ...options });

export function validateSettings(config, env, { database = true, githubToken = false } = {}) {
  const errors = [];
  for (const [key, value] of Object.entries(APPROVED)) if (config?.[key] !== value) errors.push(`config/deployment.json: ${key} must match the approved deployment target.`);
  const needed = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_PAGES_PROJECT', 'CLOUDFLARE_API_TOKEN', 'GITHUB_REPOSITORY', 'GITHUB_REF', 'GITHUB_SHA'];
  if (database) needed.push('VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (githubToken) needed.push('GITHUB_TOKEN');
  for (const name of needed) if (typeof env[name] !== 'string' || !env[name].trim()) errors.push(`${name}: missing.`);
  if (env.CLOUDFLARE_ACCOUNT_ID && !/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID)) errors.push('CLOUDFLARE_ACCOUNT_ID: expected a 32-character account ID.');
  if (env.CLOUDFLARE_PAGES_PROJECT && !/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(env.CLOUDFLARE_PAGES_PROJECT)) errors.push('CLOUDFLARE_PAGES_PROJECT: invalid project name.');
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY !== APPROVED.repository) errors.push('GITHUB_REPOSITORY: another repository is not allowed.');
  if (env.GITHUB_REF && env.GITHUB_REF !== `refs/heads/${APPROVED.branch}`) errors.push('GITHUB_REF: select the approved release branch.');
  if (env.GITHUB_SHA && !SHA.test(env.GITHUB_SHA)) errors.push('GITHUB_SHA: expected a full commit SHA.');
  if (database) {
    if (env.VITE_SUPABASE_URL && env.VITE_SUPABASE_URL !== `https://${APPROVED.supabaseProjectRef}.supabase.co`) errors.push('VITE_SUPABASE_URL: another project or protocol is not allowed.');
    const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (key) {
      let valid = /^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key);
      if (!valid && key.split('.').length === 3) {
        try { const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); valid = payload.role === 'anon' && payload.ref === APPROVED.supabaseProjectRef; } catch { /* report only the variable name */ }
      }
      if (!valid) errors.push('VITE_SUPABASE_PUBLISHABLE_KEY: use this project’s public publishable/anon key; secret/service_role keys are forbidden.');
    }
  }
  if (errors.length) throw new ReleaseError(errors);
  return { ...APPROVED, accountId: env.CLOUDFLARE_ACCOUNT_ID, projectName: env.CLOUDFLARE_PAGES_PROJECT, commitSha: env.GITHUB_SHA };
}

async function configuration(ctx, options) {
  let config;
  try { config = JSON.parse(await readFile(join(ctx.root, 'config/deployment.json'), 'utf8')); }
  catch { fail('config/deployment.json: missing or invalid JSON.'); }
  return validateSettings(config, ctx.env, options);
}
async function record(ctx, name, value) {
  const dir = join(ctx.root, '.release');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
async function recorded(ctx, name) {
  try { return JSON.parse(await readFile(join(ctx.root, '.release', name), 'utf8')); }
  catch { fail(`.release/${name}: missing or invalid; run the preceding release step.`); }
}
async function optionalRecorded(ctx, name) {
  try { return JSON.parse(await readFile(join(ctx.root, '.release', name), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; fail(`.release/${name}: invalid; run the preceding release step.`); }
}
async function jsonRequest(ctx, url, init, label) {
  let response;
  try { response = await ctx.fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }); }
  catch { fail(`${label}: request failed or timed out.`); }
  if (!response.ok) { const error = new ReleaseError([`${label}: HTTP ${response.status}.`]); error.status = response.status; throw error; }
  try { return await response.json(); } catch { fail(`${label}: expected a JSON response.`); }
}
export function createCloudflareApi(ctx, cfg) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/pages/projects/${cfg.projectName}`;
  return async (suffix = '', method = 'GET') => {
    const data = await jsonRequest(ctx, base + suffix, { method, headers: { Authorization: `Bearer ${ctx.env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' } }, 'Cloudflare Pages API');
    if (data.success !== true || !data.result) fail('Cloudflare Pages API: operation was not successful.');
    return data.result;
  };
}
export async function setup(options) {
  const ctx = context(options), cfg = await configuration(ctx, { database: true, githubToken: true });
  await latest(ctx);
  const api = createCloudflareApi(ctx, cfg);
  let project, created = false;
  try { project = await api(); }
  catch (error) {
    if (!(error instanceof ReleaseError) || error.status !== 404) throw error;
    const data = await jsonRequest(ctx, `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/pages/projects`, { method: 'POST', headers: { Authorization: `Bearer ${ctx.env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: cfg.projectName, production_branch: cfg.branch }) }, 'Cloudflare Pages project creation');
    if (data.success !== true || !data.result) fail('Cloudflare Pages project creation: operation was not successful.');
    project = data.result; created = true;
  }
  const url = validateProject(project, cfg);
  return { status: created ? 'created' : 'reused', projectName: cfg.projectName, branch: cfg.branch, commitSha: cfg.commitSha, url };
}
function pagesUrl(value, cfg, { immutable = false } = {}) {
  let url;
  try { url = new URL(value); } catch { fail('Cloudflare Pages: invalid deployment URL.'); }
  const expected = `${cfg.projectName}.pages.dev`;
  const goodHost = immutable ? new RegExp(`^[a-z0-9-]+\\.${cfg.projectName.replaceAll('-', '\\-')}\\.pages\\.dev$`).test(url.hostname) : url.hostname === expected;
  if (url.protocol !== 'https:' || !goodHost || url.username || url.password || url.port || url.search || url.hash || !['', '/'].includes(url.pathname)) fail('Cloudflare Pages: URL must belong to the configured project on pages.dev.');
  return url.origin;
}
export function validateProject(project, cfg) {
  if (project.name !== cfg.projectName || project.production_branch !== cfg.branch) fail('Cloudflare Pages project: name/production branch does not match the release target.');
  if (project.source != null) fail('Cloudflare Pages project: Git auto-deployment is enabled; use a Direct Upload project with one publisher.');
  return pagesUrl(`https://${project.subdomain}`, cfg);
}
function deploymentSha(deployment) { return deployment.deployment_trigger?.metadata?.commit_hash; }
export function validateDeployment(deployment, cfg, expectedSha) {
  if (!UUID.test(deployment?.id ?? '') || deployment.environment !== 'production' || deployment.latest_stage?.status !== 'success' || deployment.deployment_trigger?.metadata?.branch !== cfg.branch || !SHA.test(deploymentSha(deployment) ?? '')) fail('Cloudflare deployment: expected a successful production release with a recorded commit.');
  if (expectedSha && deploymentSha(deployment) !== expectedSha) fail('Cloudflare deployment: commit does not match the selected release.');
  pagesUrl(deployment.url, cfg, { immutable: true });
  return deployment;
}
export function validateMarker(marker, cfg, expected = {}) {
  if (marker?.schemaVersion !== 1 || marker.repository !== cfg.repository || marker.supabaseProjectRef !== cfg.supabaseProjectRef || !SHA.test(marker.commitSha ?? '') || !HASH.test(marker.assetHash ?? '')) fail('Published release marker: invalid repository, database project, commit or asset hash.');
  if ((expected.commitSha && marker.commitSha !== expected.commitSha) || (expected.assetHash && marker.assetHash !== expected.assetHash)) fail('Published release marker: selected commit or asset hash does not match.');
  return marker;
}
async function markerAt(ctx, url, cfg, immutable = false) {
  const origin = pagesUrl(url, cfg, { immutable });
  return jsonRequest(ctx, `${origin}/release.json`, { headers: { 'Cache-Control': 'no-cache' } }, 'Published release marker');
}
function snapshot(project, cfg, url) {
  const id = project.canonical_deployment?.id, commitSha = deploymentSha(project.canonical_deployment ?? {});
  return { schemaVersion: 1, accountId: cfg.accountId, projectName: cfg.projectName, url, deploymentId: UUID.test(id ?? '') ? id : null, commitSha: SHA.test(commitSha ?? '') ? commitSha : null };
}
function validateBefore(before, cfg) {
  if (before?.schemaVersion !== 1 || before.accountId !== cfg.accountId || before.projectName !== cfg.projectName || (before.deploymentId !== null && !UUID.test(before.deploymentId ?? ''))) fail('Release state: preflight belongs to another account or project, or has an invalid deployment identifier.');
  pagesUrl(before.url, cfg);
}
function unchangedProduction(before, project, cfg) {
  validateBefore(before, cfg);
  validateProject(project, cfg);
  const id = project.canonical_deployment?.id ?? null;
  if ((id !== null && !UUID.test(id)) || id !== before.deploymentId) fail('Production changed after preflight; start a new release instead of overwriting another publication.');
}

export async function check(options) { const ctx = context(options); return configuration(ctx); }
export async function preflight(options) {
  const ctx = context(options), database = ctx.env.RELEASE_OPERATION !== 'rollback', cfg = await configuration(ctx, { database }), api = createCloudflareApi(ctx, cfg);
  const project = await api(), url = validateProject(project, cfg);
  if (database) await jsonRequest(ctx, `${ctx.env.VITE_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: ctx.env.VITE_SUPABASE_PUBLISHABLE_KEY } }, 'Approved Supabase public auth settings');
  const before = snapshot(project, cfg, url);
  await record(ctx, 'before.json', before);
  return { status: 'ready', repository: cfg.repository, commitSha: cfg.commitSha, url, previousDeploymentId: before.deploymentId };
}
export async function latest(options) {
  const ctx = context(options), cfg = await configuration(ctx, { database: false, githubToken: true });
  const data = await jsonRequest(ctx, `https://api.github.com/repos/${APPROVED.repository}/git/ref/heads/release/production`, { headers: { Authorization: `Bearer ${ctx.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } }, 'GitHub release head');
  if (data.object?.sha !== cfg.commitSha) fail('Release is stale: the selected commit is no longer the release branch HEAD.');
  const before = await optionalRecorded(ctx, 'before.json');
  if (before !== undefined) { validateBefore(before, cfg); unchangedProduction(before, await createCloudflareApi(ctx, cfg)(), cfg); }
  return { status: 'current', commitSha: cfg.commitSha };
}

export async function hashAssets(directory) {
  const files = [];
  if ((await lstat(directory)).isSymbolicLink()) fail('Static output: symlink directories are forbidden.');
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name), name = relative(directory, path).split('\\').join('/');
      if (entry.isSymbolicLink()) fail('Static output: symlinks are forbidden.');
      if (name === '_worker.js' || name.startsWith('_worker.js/') || name === 'functions' || /(^|\/)(\.git|\.env(?:\..*)?|wrangler\.(?:toml|jsonc?))$/.test(name) || /\.(?:pem|key|p12)$/i.test(name)) fail('Static output: Worker, function, credential or deployment configuration files are forbidden.');
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && name !== 'release.json') { const data = await readFile(path); files.push({ path: name, size: data.length, sha256: digest(data) }); }
      else if (!entry.isFile()) fail('Static output: only regular files and directories are allowed.');
    }
  }
  await walk(directory);
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!files.some(file => file.path === 'index.html')) fail('Static output: index.html is required.');
  return { files, assetHash: digest(JSON.stringify(files)) };
}
function build(ctx) {
  const env = { ...ctx.env };
  delete env.CLOUDFLARE_API_TOKEN; delete env.GITHUB_TOKEN;
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: ctx.root, env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 10 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail('Production build failed. Inspect the reviewed build command; credentials were not printed.');
}
export async function prepare(options) {
  const ctx = context(options), cfg = await configuration(ctx);
  await (ctx.build ?? build)(ctx);
  const directory = resolve(ctx.root, cfg.staticDirectory), assets = await hashAssets(directory);
  let hasUrl = false, hasPublicKey = false;
  for (const file of assets.files.filter(file => /\.(?:m?js|html)$/i.test(file.path))) {
    const content = await readFile(join(directory, file.path), 'utf8');
    hasUrl ||= content.includes(ctx.env.VITE_SUPABASE_URL);
    hasPublicKey ||= content.includes(ctx.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  }
  if (!hasUrl || !hasPublicKey) fail('Production build: approved public database settings are missing from the built client assets; a configuration-free test build cannot be published.');
  const marker = { schemaVersion: 1, repository: cfg.repository, commitSha: cfg.commitSha, supabaseProjectRef: cfg.supabaseProjectRef, assetHash: assets.assetHash, builtAt: ctx.now(), runId: ctx.env.GITHUB_RUN_ID ?? null };
  await writeFile(join(directory, 'release.json'), `${JSON.stringify(marker, null, 2)}\n`);
  await record(ctx, 'manifest.json', { ...marker, files: assets.files });
  return marker;
}

async function production(ctx, cfg, api, expected, expectedId) {
  for (let attempt = 0; attempt < ctx.attempts; attempt++) {
    try {
      const project = await api(), url = validateProject(project, cfg), id = project.canonical_deployment?.id;
      if (!UUID.test(id ?? '') || (expectedId && id !== expectedId)) fail('Production canonical deployment has not reached the selected release.');
      const deployment = validateDeployment(await api(`/deployments/${id}`), cfg, expected.commitSha);
      const marker = validateMarker(await markerAt(ctx, url, cfg), cfg, expected);
      return { deployment, marker, url };
    } catch (error) {
      if (!(error instanceof ReleaseError)) throw error;
      if (attempt === ctx.attempts - 1) throw error;
      await ctx.wait(1000);
    }
  }
  fail('Production verification did not complete.');
}
async function result(ctx, cfg, action, before, observed) {
  const value = { schemaVersion: 1, action, status: 'verified', repository: cfg.repository, sourceSha: observed.marker.commitSha, assetHash: observed.marker.assetHash, supabaseProjectRef: cfg.supabaseProjectRef, url: observed.url, beforeDeploymentId: before.deploymentId, afterDeploymentId: observed.deployment.id, verifiedAt: ctx.now() };
  await record(ctx, 'result.json', value);
  if (ctx.env.GITHUB_STEP_SUMMARY) await writeFile(ctx.env.GITHUB_STEP_SUMMARY, `## ${action === 'rollback' ? 'Rollback' : 'Release'} verified\n\n- Source: \`${value.sourceSha}\`\n- URL: ${value.url}\n- Previous deployment: \`${value.beforeDeploymentId ?? 'none'}\`\n- Verified deployment: \`${value.afterDeploymentId}\`\n- Asset hash: \`${value.assetHash}\`\n\nDatabase contents were not changed by this operation.\n`, { flag: 'a' });
  return value;
}
export async function verify(options) {
  const ctx = context(options), cfg = await configuration(ctx), api = createCloudflareApi(ctx, cfg);
  const before = await recorded(ctx, 'before.json'); validateBefore(before, cfg);
  const expected = validateMarker(await recorded(ctx, 'manifest.json'), cfg, { commitSha: cfg.commitSha });
  const observed = await production(ctx, cfg, api, expected);
  return result(ctx, cfg, 'deploy', before, observed);
}
export async function rollback(options) {
  const ctx = context(options), cfg = await configuration(ctx, { database: false, githubToken: true });
  const id = ctx.env.ROLLBACK_DEPLOYMENT_ID;
  if (!UUID.test(id ?? '')) fail('ROLLBACK_DEPLOYMENT_ID: specify a previously verified production deployment UUID.');
  const before = await recorded(ctx, 'before.json'); validateBefore(before, cfg);
  const api = createCloudflareApi(ctx, cfg), project = await api();
  unchangedProduction(before, project, cfg);
  const deployment = validateDeployment(await api(`/deployments/${id}`), cfg);
  const marker = validateMarker(await markerAt(ctx, deployment.url, cfg, true), cfg, { commitSha: deploymentSha(deployment) });
  await latest(ctx);
  const response = await api(`/deployments/${id}/rollback`, 'POST');
  const expectedId = response.id ?? id;
  if (!UUID.test(expectedId)) fail('Rollback response: invalid deployment identifier.');
  const observed = await production(ctx, cfg, api, marker, expectedId);
  return result(ctx, cfg, 'rollback', before, observed);
}

export async function runCli(command, options) {
  const actions = { check, setup, preflight, prepare, latest, verify, rollback };
  if (!Object.hasOwn(actions, command)) fail('Choose check, setup, preflight, prepare, latest, verify or rollback.');
  const value = await actions[command](options);
  // Configuration includes no credential, but emit only a stable allowlist for check.
  return command === 'check' ? { status: 'configured', repository: value.repository, branch: value.branch, commitSha: value.commitSha } : value;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await runCli(process.argv[2]), null, 2)); }
  catch (error) { console.error(error instanceof ReleaseError ? `Release blocked:\n${error.message}` : 'Release blocked: unexpected operation failure; no credentials were printed.'); process.exitCode = 1; }
}
