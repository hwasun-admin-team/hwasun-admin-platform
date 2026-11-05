// Native Sites Git-contract compatibility runner; this is not the installed Sites helper.
// Credentials arrive only through hidden stdin and live only in child-process memory.
import { spawnSync } from 'node:child_process';
import { mkdir, lstat, readdir, realpath } from 'node:fs/promises';
import { resolve, dirname, parse, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SITE_TARGET = Object.freeze({
  projectId: 'appgprj_6ae94f0251048191b9645ccf5f5eca2d',
  provider: 'cloudflare_artifact',
  branch: 'main',
  remoteUrl: 'https://git.chatgpt-team.site/04b441c5-5847-41a9-acc8-905bae2f6c40/appgprj_6ae94f0251048191b9645ccf5f5eca2d.git',
});
const SHA = /^[a-f0-9]{40}$/;
export class SiteGitError extends Error {
  constructor(phase, exitCode = null) {
    super(`Site Git stopped: ${phase}${Number.isInteger(exitCode) ? ` (exit ${exitCode})` : ''}.`);
    this.phase = phase;
    this.exitCode = exitCode;
  }
}
const stop = (phase, exitCode) => { throw new SiteGitError(phase, exitCode); };

export function validateCredential(input, projectId, now = Date.now()) {
  const value = input?.credential ?? input;
  if (!value || typeof value !== 'object' || projectId !== SITE_TARGET.projectId) stop('target');
  if (value.provider !== SITE_TARGET.provider || value.remote_url !== SITE_TARGET.remoteUrl || value.branch !== SITE_TARGET.branch) stop('target');
  const authMode = value.auth_mode ?? (value.token == null ? 'work_proxy' : '');
  if (!['http_extra_header', 'work_proxy'].includes(authMode)) stop('authentication_mode');
  if (authMode === 'work_proxy' && value.token != null) stop('unexpected_token');
  if (authMode === 'http_extra_header' && (typeof value.token !== 'string' || !value.token.length || value.token.length > 16384 || /[^\x21-\x7e]/.test(value.token))) stop('credential');
  if (value.token_expires_at != null && (!Number.isFinite(Date.parse(value.token_expires_at)) || Date.parse(value.token_expires_at) <= now)) stop('credential_expired');
  return { authMode, token: authMode === 'http_extra_header' ? value.token : undefined };
}

export function gitEnvironment(auth, inherited = process.env) {
  const env = { ...inherited, GIT_TERMINAL_PROMPT: '0', GIT_TRACE_REDACT: '1' };
  for (const name of [...Object.keys(env).filter(name => name.startsWith('GIT_TRACE')), 'GIT_TRACE', 'GIT_TRACE_PACKET', 'GIT_TRACE_CURL', 'GIT_CURL_VERBOSE', 'GIT_TRACE2', 'GIT_TRACE2_EVENT', 'GIT_TRACE2_PERF', 'GIT_TRACE_SETUP', 'GIT_TRACE_SHALLOW', 'GIT_TRACE_PACK_ACCESS']) env[name] = '0';
  env.GIT_TRACE_REDACT = '1';
  let count = Number(env.GIT_CONFIG_COUNT ?? 0);
  if (!Number.isInteger(count) || count < 0 || count > 1024) stop('git_environment');
  const add = (key, value) => { env[`GIT_CONFIG_KEY_${count}`] = key; env[`GIT_CONFIG_VALUE_${count}`] = value; count++; };
  add('credential.helper', '');
  add(`credential.${SITE_TARGET.remoteUrl}.helper`, '');
  add('http.followRedirects', 'false');
  if (auth.authMode === 'http_extra_header') {
    add(`http.${SITE_TARGET.remoteUrl}.extraHeader`, '');
    add(`http.${SITE_TARGET.remoteUrl}.extraHeader`, `Authorization: Bearer ${auth.token}`);
  }
  env.GIT_CONFIG_COUNT = String(count);
  return env;
}

async function checkoutPath(input) {
  if (typeof input !== 'string' || !isAbsolute(input) || input !== resolve(input) || /[\x00-\x1f]/.test(input)) stop('checkout_path');
  if ((!input.startsWith('/workspace/') && !input.startsWith('/tmp/')) || input === '/workspace' || input === '/tmp') stop('checkout_path');
  let cursor = input;
  while (cursor !== parse(cursor).root) {
    try { if ((await lstat(cursor)).isSymbolicLink()) stop('checkout_symlink'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    cursor = dirname(cursor);
  }
  await mkdir(input, { recursive: true, mode: 0o700 });
  if ((await realpath(input)) !== input || !(await lstat(input)).isDirectory()) stop('checkout_path');
  return input;
}

export async function runSiteGit({ operation, projectId, checkout, credential, spawn = spawnSync, env = process.env, now = Date.now() }) {
  if (!['open', 'push'].includes(operation)) stop('operation');
  const auth = validateCredential(credential, projectId, now);
  const childEnv = gitEnvironment(auth, env);
  const path = await checkoutPath(checkout);
  const git = (args, phase, allowed = [0]) => {
    let result;
    try { result = spawn('git', args, { cwd: path, env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 4 * 1024 * 1024 }); }
    catch { stop(phase); }
    if (result?.error || !allowed.includes(result?.status)) stop(phase, result?.status);
    return { code: result.status, text: typeof result.stdout === 'string' ? result.stdout.trim() : '' };
  };
  const sha = (ref, phase) => { const value = git(['rev-parse', '--verify', ref], phase).text; if (!SHA.test(value)) stop(phase); return value; };
  const clean = () => { if (git(['status', '--porcelain=v1', '--untracked-files=all'], 'status').text) stop('dirty_checkout'); };
  const identity = async () => {
    try { if (!(await lstat(join(path, '.git'))).isDirectory()) stop('owned_clone_required'); }
    catch (error) { if (error instanceof SiteGitError) throw error; stop('owned_clone_required'); }
    if (git(['rev-parse', '--show-toplevel'], 'repository_root').text !== path) stop('repository_root');
    if (git(['remote', 'get-url', '--all', 'origin'], 'origin').text !== SITE_TARGET.remoteUrl) stop('origin');
    if (git(['remote', 'get-url', '--push', '--all', 'origin'], 'push_origin').text !== SITE_TARGET.remoteUrl) stop('push_origin');
    if (git(['symbolic-ref', '--quiet', '--short', 'HEAD'], 'branch').text !== SITE_TARGET.branch) stop('branch');
    clean();
  };
  const files = await readdir(path);
  if (operation === 'open' && files.length === 0) {
    git(['clone', '--branch', SITE_TARGET.branch, '--single-branch', '--no-recurse-submodules', '--origin', 'origin', SITE_TARGET.remoteUrl, path], 'clone');
  }
  await identity();
  const head = sha('HEAD', 'head');
  const tree = sha('HEAD^{tree}', 'tree');
  git(['fetch', '--no-tags', 'origin', SITE_TARGET.branch], 'fetch');
  const remoteHead = sha('FETCH_HEAD', 'remote_head');
  if (operation === 'push') {
    let manifest;
    try { manifest = JSON.parse(git(['show', 'HEAD:.openai/hosting.json'], 'hosting_manifest').text); }
    catch (error) { if (error instanceof SiteGitError) throw error; stop('hosting_manifest'); }
    if (manifest?.project_id !== SITE_TARGET.projectId) stop('hosting_project');
    if (git(['merge-base', '--is-ancestor', remoteHead, head], 'ancestry', [0, 1]).code !== 0) stop('non_fast_forward');
    git(['push', '--porcelain', 'origin', 'HEAD:refs/heads/main'], 'push');
    const rows = git(['ls-remote', '--heads', 'origin', 'refs/heads/main'], 'remote_verification').text.split('\n');
    if (rows.length !== 1 || rows[0] !== `${head}\trefs/heads/main`) stop('remote_verification');
    clean();
  }
  return { project_id: SITE_TARGET.projectId, operation, checkout_path: path, branch: SITE_TARGET.branch, commit_sha: head, tree_sha: tree, remote_sha: operation === 'push' ? head : remoteHead };
}

export function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--operation', '--project-id', '--checkout'].includes(args[i]) || typeof args[i + 1] !== 'string' || Object.hasOwn(values, args[i])) stop('arguments');
    values[args[i]] = args[i + 1];
  }
  if (Object.keys(values).length !== 3) stop('arguments');
  return { operation: values['--operation'], projectId: values['--project-id'], checkout: values['--checkout'] };
}

async function hiddenJson() {
  let terminal;
  if (process.stdin.isTTY) {
    terminal = spawnSync('stty', ['-g'], { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8' });
    if (terminal.status !== 0 || !/^[a-f0-9:;]+$/i.test(terminal.stdout.trim())) stop('terminal');
    if (spawnSync('stty', ['-echo'], { stdio: ['inherit', 'ignore', 'ignore'] }).status !== 0) stop('terminal');
  }
  try {
    process.stdout.write('Ready for Site Git JSON on stdin (input is hidden).\n');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk.toString('utf8');
      if (input.length > 65536) stop('credential_input');
      const index = input.indexOf('\n');
      if (index >= 0) {
        const line = input.slice(0, index);
        input = '';
        try { return JSON.parse(line); } catch { stop('credential_input'); }
      }
    }
    stop('credential_input');
  } finally {
    if (terminal) spawnSync('stty', [terminal.stdout.trim()], { stdio: ['inherit', 'ignore', 'ignore'] });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = parseArguments(process.argv.slice(2));
    const credential = await hiddenJson();
    try { console.log(JSON.stringify(await runSiteGit({ ...args, credential }), null, 2)); }
    finally { if (credential && typeof credential === 'object') { delete credential.token; if (credential.credential && typeof credential.credential === 'object') delete credential.credential.token; } }
  } catch (error) {
    console.error(error instanceof SiteGitError ? error.message : 'Site Git stopped: internal operation failed.');
    process.exitCode = 1;
  }
}
