import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm, symlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_TARGET } from '../scripts/sites-source.mjs';
import { prepareSiteRelease, prepareDependencies, preparationArguments, connectedBuildEnvironment, SitePrepareError } from '../scripts/sites-prepare-release.mjs';
import { writeReceiptOcrFixture } from './sites-ocr-asset-fixture.mjs';

const GITHUB = 'https://github.com/hwasun-admin-team/hwasun-admin-platform.git';
const TOKEN = 'synthetic-credential-never-print';
const SETTINGS = { VITE_SUPABASE_URL: 'https://gbqmrsyjxdoyusfcjlna.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_SYNTHETIC_PREPARATION_TEST' };
const credential = () => ({ provider: SITE_TARGET.provider, branch: 'main', auth_mode: 'http_extra_header', remote_url: SITE_TARGET.remoteUrl, token: TOKEN, token_expires_at: '2999-01-01T00:00:00Z' });
function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'sites-prepare-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const githubCheckout = join(root, 'github'), checkout = join(root, 'mirror'), origin = join(root, 'sites.git'), archive = join(root, 'out', 'release.tar.gz');
  await mkdir(githubCheckout);
  git(githubCheckout, 'init', '--quiet', '--initial-branch=main');
  git(githubCheckout, 'config', 'user.name', 'Synthetic fixture');
  git(githubCheckout, 'config', 'user.email', 'fixture@example.invalid');
  await mkdir(join(githubCheckout, '.openai'));
  await writeFile(join(githubCheckout, '.openai/hosting.json'), JSON.stringify({ project_id: SITE_TARGET.projectId, static: { directory: 'dist' } }));
  await writeFile(join(githubCheckout, '.gitignore'), 'dist/\nnode_modules/\n.cache/\n.env\n.env.*\n');
  await writeFile(join(githubCheckout, 'package.json'), JSON.stringify({ name: 'sites-preparation-fixture', private: true, devDependencies: { vite: '0.0.0', typescript: '0.0.0' } }));
  await writeFile(join(githubCheckout, 'package-lock.json'), JSON.stringify({ name: 'sites-preparation-fixture', lockfileVersion: 3 }));
  await writeFile(join(githubCheckout, '.env.example'), '# Empty configuration example, never loaded by Vite\n');
  await writeFile(join(githubCheckout, 'source.txt'), 'original source\n');
  git(githubCheckout, 'add', '-f', '.env.example');
  git(githubCheckout, 'add', '.');
  git(githubCheckout, 'commit', '--quiet', '-m', 'Initial fixture');
  const expectedSitesSha = git(githubCheckout, 'rev-parse', 'HEAD');
  git(root, 'clone', '--quiet', '--bare', githubCheckout, origin);
  git(githubCheckout, 'remote', 'add', 'origin', GITHUB);
  await writeFile(join(githubCheckout, 'source.txt'), 'reviewed updated source\n');
  git(githubCheckout, 'add', '.');
  git(githubCheckout, 'commit', '--quiet', '-m', 'Reviewed fixture change');
  const githubSha = git(githubCheckout, 'rev-parse', 'HEAD'), sourceTree = git(githubCheckout, 'rev-parse', 'HEAD^{tree}');
  const calls = [], state = { builds: 0, installs: 0, failPush: false };
  const spawn = (cmd, args, options) => {
    calls.push({ command: cmd, args: [...args], env: { ...options.env } });
    if (cmd === 'npm' || cmd === 'npm.cmd') {
      if (args[0] === 'ci') {
        state.installs++;
        assert.deepEqual(args, ['ci', '--include=dev', '--no-audit', '--no-fund', '--cache', join(checkout, '.cache/npm')]);
        assert.equal(options.env.VITE_SUPABASE_PUBLISHABLE_KEY, undefined);
        assert.equal(options.env.VITE_UNRELATED_SECRET, undefined);
        assert.equal(options.env.GITHUB_TOKEN, undefined);
        for (const name of ['vite', 'typescript']) {
          mkdirSync(join(checkout, 'node_modules', name), { recursive: true });
          writeFileSync(join(checkout, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '0.0.0' }));
        }
        return { status: 0, stdout: '' };
      }
      state.builds++;
      assert.equal(options.env.VITE_COLLABORATION_PREVIEW, 'false');
      assert.equal(options.env.VITE_DATA_MODE, 'supabase');
      assert.equal(options.env.VITE_UNRELATED_SECRET, undefined);
      assert.equal(options.env.GITHUB_TOKEN, undefined);
      mkdirSync(join(checkout, 'dist/assets'), { recursive: true });
      writeFileSync(join(checkout, 'dist/index.html'), '<script type="module" src="/assets/index-fixture.js"></script>');
      writeFileSync(join(checkout, 'dist/assets/index-fixture.js'), SETTINGS.VITE_SUPABASE_URL + ' ' + SETTINGS.VITE_SUPABASE_PUBLISHABLE_KEY);
      writeReceiptOcrFixture(join(checkout, 'dist'));
      return { status: 0, stdout: '' };
    }
    const actual = [...args];
    if (cmd === 'git') {
      if (actual[0] === 'clone') actual[actual.indexOf(SITE_TARGET.remoteUrl)] = origin;
      else if (['fetch', 'push', 'ls-remote'].includes(actual[0]) && actual.includes('origin') && options.cwd === checkout) actual[actual.indexOf('origin')] = origin;
      if (actual[0] === 'push' && state.failPush) return { status: 1, stdout: TOKEN, stderr: TOKEN };
    }
    const r = spawnSync(cmd, actual, options);
    if (cmd === 'git' && args[0] === 'clone' && r.status === 0) git(checkout, 'remote', 'set-url', 'origin', SITE_TARGET.remoteUrl);
    return r;
  };
  return { root, githubCheckout, checkout, origin, archive, expectedSitesSha, githubSha, sourceTree, calls, state, spawn,
    options: { githubCheckout, checkout, archive, expectedSitesSha, githubSha, credential: credential(), settings: SETTINGS, spawn, env: { ...process.env, VITE_COLLABORATION_PREVIEW: 'true', VITE_UNRELATED_SECRET: 'DO_NOT_COMPILE', GITHUB_TOKEN: 'DO_NOT_FORWARD' } } };
}

test('one preparation imports the exact tree, pushes normally, builds once and returns native arguments without CI claims or credentials', async t => {
  const f = await fixture(t);
  const r = await prepareSiteRelease(f.options);
  assert.equal(r.state, 'awaiting_native_publication');
  assert.equal(r.ci_verification, 'publisher_must_verify_trusted_github_evidence');
  assert.equal(r.sourceTree, f.sourceTree);
  assert.equal(r.commit_sha, git(f.origin, 'rev-parse', 'main'));
  assert.equal(git(f.checkout, 'rev-parse', 'HEAD^'), f.expectedSitesSha);
  assert.equal(git(f.checkout, 'rev-parse', 'HEAD^{tree}'), f.sourceTree);
  assert.equal(f.state.builds, 1);
  assert.equal(f.state.installs, 1);
  assert.equal(r.reused_archive, false);
  assert.deepEqual(r.next.save_arguments, { project_id: SITE_TARGET.projectId, commit_sha: r.commit_sha, archive: f.archive });
  const receipt = await readFile(r.preparation_record, 'utf8');
  assert.ok(!JSON.stringify(r).includes(TOKEN) && !receipt.includes(TOKEN) && !receipt.includes(SETTINGS.VITE_SUPABASE_PUBLISHABLE_KEY));
  assert.ok(!f.calls.some(c => c.args.includes('--force')));
  assert.ok(!f.calls.some(c => JSON.stringify(c.args).includes(TOKEN)));
  assert.ok(!(await readFile(join(f.checkout, '.git/config'), 'utf8')).includes(TOKEN));
  assert.equal(git(f.githubCheckout, 'status', '--porcelain'), '');
});

test('retry reuses the identical verified archive and never rebuilds or changes its bytes', async t => {
  const f = await fixture(t);
  const first = await prepareSiteRelease(f.options), bytes = await readFile(f.archive);
  const second = await prepareSiteRelease(f.options);
  assert.equal(second.commit_sha, first.commit_sha);
  assert.equal(second.archive_sha256, first.archive_sha256);
  assert.equal(second.reused_archive, true);
  assert.equal(f.state.builds, 1);
  assert.equal(f.state.installs, 1);
  assert.deepEqual(await readFile(f.archive), bytes);
});

test('a replacement executor reuses the transferred archive and preparation record without dist', async t => {
  const f = await fixture(t);
  const first = await prepareSiteRelease(f.options), bytes = await readFile(f.archive);
  const replacement = join(f.root, 'replacement');
  await mkdir(replacement);
  const archive = join(replacement, 'release.tar.gz');
  await rename(f.archive, archive);
  await rename(first.preparation_record, archive + '.prepare.json');
  await rm(join(f.checkout, 'dist'), { recursive: true });
  await rm(join(f.checkout, 'node_modules'), { recursive: true });

  const resumed = await prepareSiteRelease({ ...f.options, archive });
  assert.equal(resumed.reused_archive, true);
  assert.equal(resumed.commit_sha, first.commit_sha);
  assert.equal(resumed.next.save_arguments.archive, archive);
  assert.equal(f.state.builds, 1);
  assert.equal(f.state.installs, 1);
  assert.deepEqual(await readFile(archive), bytes);
  await assert.rejects(readFile(join(f.checkout, 'dist/index.html')), { code: 'ENOENT' });
});

test('recovery also requires the release identity inside the transferred archive', async t => {
  const f = await fixture(t);
  const first = await prepareSiteRelease(f.options);
  const metadataPath = join(f.checkout, 'dist/release.json');
  const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
  await writeFile(metadataPath, JSON.stringify({ ...metadata, sourceTree: 'f'.repeat(40) }));
  const tar = spawnSync('tar', ['-czf', f.archive, '--', '.openai/hosting.json', 'dist'], { cwd: f.checkout });
  assert.equal(tar.status, 0);
  const record = JSON.parse(await readFile(first.preparation_record, 'utf8'));
  record.archive_sha256 = createHash('sha256').update(await readFile(f.archive)).digest('hex');
  await writeFile(first.preparation_record, JSON.stringify(record));
  await rm(join(f.checkout, 'dist'), { recursive: true });

  await assert.rejects(prepareSiteRelease(f.options), error => error.phase === 'cached_release_source');
  assert.equal(f.state.builds, 1);
});

test('a failed push resumes the known single import commit without creating another commit or rebuilding twice', async t => {
  const f = await fixture(t);
  f.state.failPush = true;
  await assert.rejects(prepareSiteRelease(f.options), e => !e.message.includes(TOKEN));
  const local = git(f.checkout, 'rev-parse', 'HEAD');
  assert.equal(git(f.origin, 'rev-parse', 'main'), f.expectedSitesSha);
  assert.equal(f.state.builds, 0);
  f.state.failPush = false;
  const resumed = await prepareSiteRelease(f.options);
  assert.equal(resumed.commit_sha, local);
  assert.equal(f.state.builds, 1);
});

test('fresh archives reuse installed dependencies, while stale stamps and missing packages trigger one clean install', async t => {
  const f = await fixture(t);
  await prepareSiteRelease(f.options);
  const second = await prepareSiteRelease({ ...f.options, archive: join(f.root, 'out', 'second.tar.gz') });
  assert.equal(second.dependency_install.reused, true);
  assert.equal(f.state.installs, 1);
  assert.equal(f.state.builds, 2);
  await writeFile(join(f.checkout, 'node_modules/.cache/hwasun-sites-dependencies.json'), JSON.stringify({ schemaVersion: 1, kind: 'sites_dependency_install', fingerprint: 'stale' }));
  const third = await prepareSiteRelease({ ...f.options, archive: join(f.root, 'out', 'third.tar.gz') });
  assert.equal(third.dependency_install.reused, false);
  assert.equal(f.state.installs, 2);
  await rm(join(f.checkout, 'node_modules/vite'), { recursive: true });
  await prepareSiteRelease({ ...f.options, archive: join(f.root, 'out', 'fourth.tar.gz') });
  assert.equal(f.state.installs, 3);
});

test('the owned writable cache overrides a read-only inherited npm cache without changing global settings', async t => {
  const f = await fixture(t);
  const readonlyCache = '/proc/hwasun-readonly-npm-cache';
  const env = { ...f.options.env, npm_config_cache: readonlyCache };
  await prepareSiteRelease({ ...f.options, env });
  const install = f.calls.find(call => call.command === 'npm' && call.args[0] === 'ci');
  const explicit = install.args[install.args.indexOf('--cache') + 1];
  assert.equal(explicit, join(f.checkout, '.cache/npm'));
  assert.equal(install.env.npm_config_cache, readonlyCache);
  // Exercise npm's actual precedence rules; this performs no install or network.
  const config = spawnSync('npm', ['config', 'get', 'cache', '--cache', explicit], { cwd: f.checkout, env: install.env, encoding: 'utf8' });
  assert.equal(config.status, 0, config.stderr);
  assert.equal(config.stdout.trim(), explicit);
  const probe = join(explicit, 'fixture-writable-check');
  await writeFile(probe, 'own cache is writable');
  await rm(probe);
  assert.equal(env.npm_config_cache, readonlyCache);
  assert.equal(f.state.installs, 1);
});

test('an npm cache or its parent cannot redirect writes through a symlink', async t => {
  const f = await fixture(t), target = join(f.root, 'outside-cache');
  await mkdir(target);
  let calls = 0;
  const spawn = () => { calls++; throw new Error('Must not install through a cache alias'); };
  await symlink(target, join(f.githubCheckout, '.cache'));
  await assert.rejects(prepareDependencies({ checkout: f.githubCheckout, spawn }), e => e.phase === 'dependency_cache');
  await rm(join(f.githubCheckout, '.cache'));
  await mkdir(join(f.githubCheckout, '.cache'));
  await symlink(target, join(f.githubCheckout, '.cache/npm'));
  await assert.rejects(prepareDependencies({ checkout: f.githubCheckout, spawn }), e => e.phase === 'dependency_cache');
  assert.equal(calls, 0);
});

test('a changed lockfile invalidates dependency installation even when the packages still exist', async t => {
  const f = await fixture(t);
  const first = await prepareSiteRelease(f.options);
  await writeFile(join(f.githubCheckout, 'package-lock.json'), JSON.stringify({ name: 'sites-preparation-fixture', lockfileVersion: 3, changedFixture: true }));
  git(f.githubCheckout, 'add', '.'); git(f.githubCheckout, 'commit', '--quiet', '-m', 'Changed dependency lock fixture');
  const githubSha = git(f.githubCheckout, 'rev-parse', 'HEAD');
  const result = await prepareSiteRelease({ ...f.options, githubSha, expectedSitesSha: first.commit_sha, archive: join(f.root, 'out', 'new-lock.tar.gz') });
  assert.equal(result.dependency_install.reused, false);
  assert.equal(f.state.installs, 2);
  assert.equal(f.state.builds, 2);
});

test('an unexpected Site remote commit is preserved and stops before import, push, or build', async t => {
  const f = await fixture(t), writer = join(f.root, 'other-writer');
  git(f.root, 'clone', '--quiet', f.origin, writer);
  git(writer, 'config', 'user.name', 'Another publisher'); git(writer, 'config', 'user.email', 'other@example.invalid');
  await writeFile(join(writer, 'other.txt'), 'keep another publisher work');
  git(writer, 'add', '.'); git(writer, 'commit', '--quiet', '-m', 'Another publication'); git(writer, 'push', '--quiet', 'origin', 'main');
  const remote = git(f.origin, 'rev-parse', 'main');
  await assert.rejects(prepareSiteRelease(f.options), e => e instanceof SitePrepareError && e.phase === 'unexpected_sites_remote');
  assert.equal(git(f.origin, 'rev-parse', 'main'), remote);
  assert.equal(f.state.builds, 0);
  assert.ok(!f.calls.some(c => c.args[0] === 'push' || c.args[0] === 'read-tree'));
});

test('dirty GitHub sources, alternate origins, and changed GitHub trees never reach the Site remote', async t => {
  const f = await fixture(t);
  await writeFile(join(f.githubCheckout, 'source.txt'), 'unfinished colleague edit');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'dirty_github_checkout');
  git(f.githubCheckout, 'checkout', '--', 'source.txt');
  git(f.githubCheckout, 'remote', 'set-url', 'origin', 'https://example.invalid/wrong.git');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'github_origin');
  git(f.githubCheckout, 'remote', 'set-url', 'origin', GITHUB);
  await assert.rejects(prepareSiteRelease({ ...f.options, githubSha: f.expectedSitesSha }), e => e.phase === 'github_source_changed');
  assert.ok(!f.calls.some(c => c.args[0] === 'clone'));
});

test('ignored local environment settings stop preparation before import or build', async t => {
  const f = await fixture(t);
  await prepareSiteRelease(f.options);
  await writeFile(join(f.checkout, '.env.local'), 'VITE_UNEXPECTED=synthetic');
  const before = git(f.checkout, 'rev-parse', 'HEAD');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'local_environment_file');
  assert.equal(git(f.checkout, 'rev-parse', 'HEAD'), before);
  assert.equal(f.state.builds, 1);
});

test('a forced tracked build environment file is rejected before importing or building the GitHub commit', async t => {
  const f = await fixture(t);
  await writeFile(join(f.githubCheckout, '.env.production'), 'VITE_UNEXPECTED=never compile this');
  git(f.githubCheckout, 'add', '-f', '.env.production');
  git(f.githubCheckout, 'commit', '--quiet', '-m', 'Forced build environment fixture');
  const githubSha = git(f.githubCheckout, 'rev-parse', 'HEAD');
  await assert.rejects(prepareSiteRelease({ ...f.options, githubSha }), e => e.phase === 'github_environment_file');
  assert.equal(f.state.builds, 0);
  assert.ok(!f.calls.some(c => c.args[0] === 'clone' || c.args[0] === 'read-tree'));
  assert.equal(git(f.origin, 'rev-parse', 'main'), f.expectedSitesSha);
});

test('changed archive bytes, changed built assets, and changed settings cannot reuse or overwrite a prepared archive', async t => {
  const f = await fixture(t);
  await prepareSiteRelease(f.options);
  const bytes = await readFile(f.archive);
  await writeFile(f.archive, Buffer.concat([bytes, Buffer.from('tampered')]));
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'preparation_record');
  assert.deepEqual(await readFile(f.archive), Buffer.concat([bytes, Buffer.from('tampered')]));
  await writeFile(f.archive, bytes);
  await writeFile(join(f.checkout, 'dist/index.html'), 'modified built assets');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'cached_assets_changed');
  assert.equal(f.state.builds, 1);
  await assert.rejects(prepareSiteRelease({ ...f.options, settings: { ...SETTINGS, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ANOTHER_SYNTHETIC_PUBLIC' } }), e => e.phase === 'preparation_record');
  assert.deepEqual(await readFile(f.archive), bytes);
});

test('an existing archive without provenance and an active preparation lock are never overwritten', async t => {
  const f = await fixture(t);
  await mkdir(join(f.root, 'out'), { recursive: true });
  await writeFile(f.archive, 'existing archive');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'existing_archive');
  assert.equal(await readFile(f.archive, 'utf8'), 'existing archive');
  await writeFile(f.checkout + '.release-lock', 'another active preparation');
  await assert.rejects(prepareSiteRelease(f.options), e => e.phase === 'release_lock_held');
  assert.equal(await readFile(f.checkout + '.release-lock', 'utf8'), 'another active preparation');
});

test('different mirror checkouts cannot prepare the same archive concurrently', async t => {
  const f = await fixture(t);
  let announce, release;
  const started = new Promise(resolve => { announce = resolve; });
  const resume = new Promise(resolve => { release = resolve; });
  const first = prepareSiteRelease({ ...f.options, onStage: async stage => { if (stage === 'before_build') { announce(); await resume; } } });
  await Promise.race([started, first.then(() => { throw new Error('Expected the build to pause.'); })]);
  const otherCheckout = join(f.root, 'another-mirror');
  try {
    await assert.rejects(prepareSiteRelease({ ...f.options, checkout: otherCheckout }), e => e.phase === 'archive_lock_held');
    await assert.rejects(readFile(f.archive), { code: 'ENOENT' });
    await assert.rejects(readFile(otherCheckout + '.release-lock'), { code: 'ENOENT' });
  } finally { release(); await first; }
  assert.equal(f.state.builds, 1);
  await assert.rejects(readFile(f.archive + '.release-lock'), { code: 'ENOENT' });
});

test('checkout and archive aliases cannot redirect writes through symlinks or into source checkouts', async t => {
  const f = await fixture(t);
  await symlink(f.githubCheckout, join(f.root, 'alias'));
  await assert.rejects(prepareSiteRelease({ ...f.options, githubCheckout: join(f.root, 'alias') }), e => e.phase === 'github_checkout');
  await assert.rejects(prepareSiteRelease({ ...f.options, archive: join(f.githubCheckout, 'archive.tar.gz') }), e => e.phase === 'separate_paths');
  await assert.rejects(prepareSiteRelease({ ...f.options, checkout: f.githubCheckout }), e => e.phase === 'separate_paths');
  await assert.rejects(prepareSiteRelease({ ...f.options, checkout: join(f.githubCheckout, 'nested-mirror') }), e => e.phase === 'separate_paths');
});

test('CLI accepts only explicit SHA/path arguments and never credentials as arguments', () => {
  const args = ['--github-checkout', '/tmp/source', '--github-sha', 'a'.repeat(40), '--expected-sites-sha', 'b'.repeat(40), '--checkout', '/tmp/sites', '--archive', '/tmp/archive.tar.gz'];
  assert.equal(preparationArguments(args).githubSha, 'a'.repeat(40));
  for (const input of [[], [...args, '--token', TOKEN], args.slice(0, -1), [...args, '--archive', '/tmp/other'], args.map(x => x === 'a'.repeat(40) ? 'develop' : x)]) assert.throws(() => preparationArguments(input), e => e instanceof SitePrepareError && !e.message.includes(TOKEN));
});

test('connected builds discard unrelated Vite variables and force the approved production mode', () => {
  const input = { VITE_COLLABORATION_PREVIEW: 'true', VITE_SUPABASE_URL: 'wrong', VITE_EXTRA_SECRET: 'do not compile', PATH: '/safe/path', HTTPS_PROXY: 'preserved-proxy', GITHUB_TOKEN: 'do not forward' };
  const env = connectedBuildEnvironment(input, SETTINGS);
  assert.equal(env.VITE_EXTRA_SECRET, undefined);
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.PATH, input.PATH);
  assert.equal(env.HTTPS_PROXY, input.HTTPS_PROXY);
  assert.equal(env.VITE_COLLABORATION_PREVIEW, 'false');
  assert.equal(env.VITE_DATA_MODE, 'supabase');
  assert.equal(env.VITE_SUPABASE_URL, SETTINGS.VITE_SUPABASE_URL);
  assert.equal(input.VITE_COLLABORATION_PREVIEW, 'true');
});
