import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SITE_TARGET, SiteGitError, validateCredential, gitEnvironment, parseArguments, runSiteGit } from '../scripts/sites-source.mjs';

const TOKEN = 'synthetic-test-token-that-must-never-be-printed';
const credential = () => ({ provider: SITE_TARGET.provider, branch: 'main', auth_mode: 'http_extra_header', remote_url: SITE_TARGET.remoteUrl, token: TOKEN, token_expires_at: '2999-01-01T00:00:00Z' });
const args = checkout => ({ operation: 'open', projectId: SITE_TARGET.projectId, checkout, credential: credential() });
function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'sites-source-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = join(root, 'origin.git'), initial = join(root, 'initial'), checkout = join(root, 'checkout');
  await mkdir(initial);
  git(root, 'init', '--bare', '--initial-branch=main', origin);
  git(initial, 'init', '--initial-branch=main');
  git(initial, 'config', 'user.name', 'Synthetic Test');
  git(initial, 'config', 'user.email', 'test@example.invalid');
  await mkdir(join(initial, '.openai'));
  await writeFile(join(initial, '.openai/hosting.json'), JSON.stringify({ project_id: SITE_TARGET.projectId, static: { directory: 'dist' } }));
  await writeFile(join(initial, 'tracked.txt'), 'initial\n');
  git(initial, 'add', '.'); git(initial, 'commit', '-m', 'Initial synthetic source');
  git(initial, 'remote', 'add', 'origin', origin); git(initial, 'push', 'origin', 'main');
  const calls = [];
  const spawn = (command, commandArgs, options) => {
    assert.equal(command, 'git');
    calls.push({ args: [...commandArgs], env: { ...options.env }, stdio: options.stdio });
    const actual = [...commandArgs];
    const verb = actual[0];
    if (verb === 'clone') actual[actual.indexOf(SITE_TARGET.remoteUrl)] = origin;
    else if (['fetch', 'push', 'ls-remote'].includes(verb)) actual[actual.indexOf('origin')] = origin;
    const result = spawnSync(command, actual, options);
    if (verb === 'clone' && result.status === 0) {
      git(checkout, 'remote', 'set-url', 'origin', SITE_TARGET.remoteUrl);
      git(checkout, 'config', 'user.name', 'Synthetic Test');
      git(checkout, 'config', 'user.email', 'test@example.invalid');
    }
    return result;
  };
  return { root, origin, initial, checkout, calls, spawn };
}

test('credential target and auth modes are exact, with no token or injected value in failures', () => {
  for (const changes of [
    { provider: 'another-provider' }, { branch: 'develop' }, { remote_url: SITE_TARGET.remoteUrl + '?token=' + TOKEN },
    { remote_url: SITE_TARGET.remoteUrl.replace('https:', 'http:') }, { auth_mode: 'guess-another-mode' },
    { token: TOKEN + '\nAuthorization: injected' }, { token_expires_at: '2000-01-01' },
    { auth_mode: 'work_proxy' },
  ]) {
    assert.throws(() => validateCredential({ ...credential(), ...changes }, SITE_TARGET.projectId), error => error instanceof SiteGitError && !error.message.includes(TOKEN));
  }
  assert.throws(() => validateCredential(credential(), 'wrong-project'), SiteGitError);
  assert.equal(validateCredential({ credential: credential() }, SITE_TARGET.projectId).authMode, 'http_extra_header');
});

test('HTTP credential is scoped to the approved remote in child memory, never command arguments', () => {
  const inherited = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.inherited', GIT_CONFIG_VALUE_0: 'preserved', GIT_TRACE: '/tmp/unsafe-log', GIT_TRACE_FSMONITOR: '1' };
  const env = gitEnvironment(validateCredential(credential(), SITE_TARGET.projectId), inherited);
  assert.equal(env.GIT_CONFIG_VALUE_0, 'preserved');
  const pairs = Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);
  assert.ok(pairs.some(([key, value]) => key === `http.${SITE_TARGET.remoteUrl}.extraHeader` && value === `Authorization: Bearer ${TOKEN}`));
  assert.ok(pairs.some(([key, value]) => key === 'credential.helper' && value === ''));
  assert.equal(env.GIT_TERMINAL_PROMPT, '0'); assert.equal(env.GIT_TRACE, '0'); assert.equal(env.GIT_TRACE_FSMONITOR, '0');
  assert.equal(inherited.GIT_TRACE, '/tmp/unsafe-log');
});

test('work_proxy uses no token or injected authentication header', () => {
  const value = credential(); delete value.token; value.auth_mode = 'work_proxy';
  const env = gitEnvironment(validateCredential(value, SITE_TARGET.projectId), {});
  assert.ok(!Object.entries(env).some(([key, value]) => key.startsWith('GIT_CONFIG_VALUE_') && value.includes('Authorization')));
});

test('argument parsing accepts only the explicit operation, project and owned checkout', () => {
  assert.deepEqual(parseArguments(['--operation', 'open', '--project-id', SITE_TARGET.projectId, '--checkout', '/tmp/owned-sites']), { operation: 'open', projectId: SITE_TARGET.projectId, checkout: '/tmp/owned-sites' });
  for (const argv of [[], ['--token', TOKEN], ['--operation', 'open', '--operation', 'push'], ['--operation']]) assert.throws(() => parseArguments(argv), SiteGitError);
});

test('open clones a real local fixture and returns only safe provenance without persisting credentials', async t => {
  const f = await fixture(t);
  const result = await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  assert.equal(result.commit_sha, git(f.initial, 'rev-parse', 'HEAD'));
  assert.equal(result.remote_sha, result.commit_sha); assert.match(result.tree_sha, /^[a-f0-9]{40}$/);
  assert.ok(!JSON.stringify(result).includes(TOKEN));
  assert.ok(!(await readFile(join(f.checkout, '.git/config'), 'utf8')).includes(TOKEN));
  assert.ok(f.calls.every(call => !JSON.stringify(call.args).includes(TOKEN) && call.stdio[0] === 'ignore'));
});

test('existing checkout open fetches an advanced source without overwriting local files or HEAD', async t => {
  const f = await fixture(t); const initial = await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  await writeFile(join(f.initial, 'tracked.txt'), 'remote advanced\n'); git(f.initial, 'add', '.'); git(f.initial, 'commit', '-m', 'Advance remote'); git(f.initial, 'push', 'origin', 'main');
  f.calls.length = 0;
  const result = await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  assert.equal(result.commit_sha, initial.commit_sha); assert.notEqual(result.remote_sha, result.commit_sha);
  assert.equal(await readFile(join(f.checkout, 'tracked.txt'), 'utf8'), 'initial\n');
  assert.ok(!f.calls.some(call => ['reset', 'merge', 'checkout', 'pull'].includes(call.args[0])));
});

test('dirty files, wrong branch and alternate push destinations stop before fetching or pushing', async t => {
  const f = await fixture(t); await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  await writeFile(join(f.checkout, 'untracked.txt'), 'leave my work intact');
  f.calls.length = 0;
  await assert.rejects(runSiteGit({ ...args(f.checkout), operation: 'push', spawn: f.spawn }), error => error.phase === 'dirty_checkout');
  assert.ok(!f.calls.some(call => ['fetch', 'push'].includes(call.args[0])));
  await rm(join(f.checkout, 'untracked.txt'));
  git(f.checkout, 'switch', '-c', 'another-branch');
  await assert.rejects(runSiteGit({ ...args(f.checkout), spawn: f.spawn }), error => error.phase === 'branch');
  git(f.checkout, 'switch', 'main'); git(f.checkout, 'remote', 'set-url', '--push', 'origin', 'https://github.com/elsewhere/repo.git');
  await assert.rejects(runSiteGit({ ...args(f.checkout), operation: 'push', spawn: f.spawn }), error => error.phase === 'push_origin');
});

test('normal fast-forward push is verified remotely and no force operation is used', async t => {
  const f = await fixture(t); await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  await writeFile(join(f.checkout, 'tracked.txt'), 'reviewed change\n'); git(f.checkout, 'add', '.'); git(f.checkout, 'commit', '-m', 'Reviewed change');
  f.calls.length = 0;
  const result = await runSiteGit({ ...args(f.checkout), operation: 'push', spawn: f.spawn });
  assert.equal(result.remote_sha, git(f.origin, 'rev-parse', 'main'));
  const push = f.calls.find(call => call.args[0] === 'push');
  assert.deepEqual(push.args, ['push', '--porcelain', 'origin', 'HEAD:refs/heads/main']);
  assert.ok(!JSON.stringify(f.calls.map(call => call.args)).includes('--force'));
});

test('divergent history and a wrong hosting project never reach push', async t => {
  const f = await fixture(t); await runSiteGit({ ...args(f.checkout), spawn: f.spawn });
  await writeFile(join(f.initial, 'remote.txt'), 'remote change'); git(f.initial, 'add', '.'); git(f.initial, 'commit', '-m', 'Remote change'); git(f.initial, 'push', 'origin', 'main');
  await writeFile(join(f.checkout, 'local.txt'), 'local change'); git(f.checkout, 'add', '.'); git(f.checkout, 'commit', '-m', 'Local change');
  f.calls.length = 0;
  await assert.rejects(runSiteGit({ ...args(f.checkout), operation: 'push', spawn: f.spawn }), error => error.phase === 'non_fast_forward');
  assert.ok(!f.calls.some(call => call.args[0] === 'push'));
  await writeFile(join(f.checkout, '.openai/hosting.json'), JSON.stringify({ project_id: 'another-project' })); git(f.checkout, 'add', '.'); git(f.checkout, 'commit', '-m', 'Wrong target');
  await assert.rejects(runSiteGit({ ...args(f.checkout), operation: 'push', spawn: f.spawn }), error => error.phase === 'hosting_project');
});

test('Git failures discard all stdout, stderr and exception details containing credentials', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sites-redaction-')); t.after(() => rm(root, { recursive: true, force: true }));
  for (const spawn of [() => ({ status: 128, stdout: TOKEN, stderr: `Authorization: Bearer ${TOKEN}` }), () => { throw new Error(TOKEN); }]) {
    await assert.rejects(runSiteGit({ ...args(join(root, 'checkout')), spawn }), error => error instanceof SiteGitError && !error.message.includes(TOKEN) && error.phase === 'clone');
  }
});

test('a checkout symlink or a nonempty nonrepository is never overwritten', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sites-path-')); t.after(() => rm(root, { recursive: true, force: true }));
  const actual = join(root, 'actual'); await mkdir(actual); await symlink(actual, join(root, 'link'));
  await assert.rejects(runSiteGit(args(join(root, 'link'))), error => error.phase === 'checkout_symlink');
  await writeFile(join(actual, 'keep.txt'), 'keep');
  await assert.rejects(runSiteGit(args(actual)), error => error.phase === 'owned_clone_required');
  assert.equal(await readFile(join(actual, 'keep.txt'), 'utf8'), 'keep');
});
