import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { HANDOFF_TARGET, contributionRoute, createReadiness, recordReadiness } from '../scripts/sites-handoff.mjs';

const input = () => ({
  repository: HANDOFF_TARGET.repository, projectId: HANDOFF_TARGET.projectId,
  ref: HANDOFF_TARGET.ref, githubSha: 'a'.repeat(40), githubTree: 'b'.repeat(40),
  actor: 'wwemy28-dev', eventName: 'push', runId: '123', runAttempt: '1', checksResult: 'success',
});
test('Sites 404 does not block independently authorized GitHub editing and local preview', () => {
  const route = contributionRoute({ githubAccess: 'available', sitesAccess: 'unavailable' });
  assert.equal(route.source_work, 'continue_authorized_github_work');
  assert.equal(route.preview, 'local_environment_preview');
  assert.equal(route.publication, 'handoff_to_authorized_publisher');
  assert.equal(route.native_sites_annotations, 'unavailable_in_this_connection');
  assert.equal(route.permission_granted, false);
});
test('viewer and unknown Sites roles route publication to an authorized publisher', () => {
  for (const sitesAccess of ['viewer', 'unknown']) {
    assert.equal(contributionRoute({ githubAccess: 'available', sitesAccess }).publication, 'handoff_to_authorized_publisher');
  }
});
test('a reported owner/editor role still requires native verification, never grants permission', () => {
  for (const sitesAccess of ['owner', 'editor']) {
    const route = contributionRoute({ githubAccess: 'available', sitesAccess });
    assert.equal(route.publication, 'verify_native_access_and_release');
    assert.equal(route.native_sites_annotations, 'verify_in_own_account');
    assert.equal(route.permission_granted, false);
  }
});
test('GitHub access remains a separate gate and invalid states are rejected', () => {
  assert.equal(contributionRoute({ githubAccess: 'unavailable', sitesAccess: 'owner' }).source_work, 'blocked_github_access');
  assert.throws(() => contributionRoute({ githubAccess: 'available', sitesAccess: 'admin' }));
});
test('readiness pins source/CI and never asserts review, access, or deployment', () => {
  const record = createReadiness(input());
  assert.equal(record.schemaVersion, 2);
  assert.equal(record.github_sha, input().githubSha);
  assert.equal(record.github_tree, input().githubTree);
  assert.equal(record.source_ref, HANDOFF_TARGET.ref);
  assert.equal(record.state, 'awaiting_sites_publication');
  assert.equal(record.review.state, 'not_verified');
  assert.deepEqual(record.publication, { state: 'not_started', automatic: false, native_site_access: 'not_verified', deployment_id: null, version_id: null });
  assert.equal(record.checks.url, 'https://github.com/' + HANDOFF_TARGET.repository + '/actions/runs/123/attempts/1');
  assert.equal(record.requested_by.login, 'wwemy28-dev');
});
for (const [label, changes] of [
  ['different repository', { repository: 'other/project' }],
  ['different Site', { projectId: 'other-site' }],
  ['unreleased development ref', { ref: 'refs/heads/develop' }],
  ['pull-request event', { eventName: 'pull_request' }],
  ['incomplete SHA', { githubSha: 'abcd123' }],
  ['zero SHA', { githubSha: '0'.repeat(40) }],
  ['invalid tree', { githubTree: 'invalid' }],
  ['invalid actor', { actor: 'name\ncommand' }],
  ['untrusted run URL', { runId: '../other' }],
  ['missing attempt', { runAttempt: undefined }],
  ['failed checks', { checksResult: 'failure' }],
  ['skipped checks', { checksResult: 'skipped' }],
  ['cancelled checks', { checksResult: 'cancelled' }],
]) test('rejects ' + label, () => assert.throws(() => createReadiness({ ...input(), ...changes })));
test('unknown fields and unrelated environment data cannot enter the handoff', () => {
  const record = createReadiness({ ...input(), token: 'synthetic-secret', arbitrary_prompt: 'do something else', publication: { state: 'succeeded' } });
  assert.doesNotMatch(JSON.stringify(record), /synthetic-secret|arbitrary_prompt|succeeded/);
});
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'hwasun-handoff-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const emptyConfig = join(directory, 'empty-config');
  writeFileSync(emptyConfig, '');
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyConfig, GIT_AUTHOR_NAME: 'Synthetic', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Synthetic', GIT_COMMITTER_EMAIL: 'test@example.invalid' } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '--initial-branch=release/production');
  mkdirSync(join(directory, '.openai'));
  writeFileSync(join(directory, '.openai/hosting.json'), JSON.stringify({ project_id: HANDOFF_TARGET.projectId, static: { directory: 'dist' } }));
  git('add', '.'); git('commit', '-m', 'Synthetic source');
  const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: HANDOFF_TARGET.repository, GITHUB_REF: HANDOFF_TARGET.ref,
    GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_ACTOR: 'wwemy28-dev', GITHUB_EVENT_NAME: 'push',
    GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', VALIDATION_RESULT: 'success' };
  return { directory, env };
}
test('CLI builder validates real Git HEAD/tree and writes a pending artifact without network', (t) => {
  const f = fixture(t);
  const result = recordReadiness({ cwd: f.directory, env: f.env });
  const saved = JSON.parse(readFileSync(join(f.directory, '.release/sites-readiness.json'), 'utf8'));
  assert.deepEqual(saved, result);
  assert.equal(saved.github_sha, f.env.GITHUB_SHA);
  assert.equal(saved.publication.automatic, false);
  assert.throws(() => recordReadiness({ cwd: f.directory, env: f.env }), /EEXIST/);
});
test('checkout mismatch, dirty source and non-CI use fail before an artifact is written', (t) => {
  const f = fixture(t);
  assert.throws(() => recordReadiness({ cwd: f.directory, env: { ...f.env, GITHUB_SHA: 'f'.repeat(40) } }), /checkout_sha_mismatch/);
  assert.throws(() => recordReadiness({ cwd: f.directory, env: { ...f.env, GITHUB_ACTIONS: 'false' } }), /github_actions_context_required/);
  writeFileSync(join(f.directory, '.openai/hosting.json'), '{}');
  assert.throws(() => recordReadiness({ cwd: f.directory, env: f.env }), /tracked_changes/);
  assert.throws(() => readFileSync(join(f.directory, '.release/sites-readiness.json')));
});
test('output symlinks cannot redirect the handoff', (t) => {
  const f = fixture(t);
  const target = join(f.directory, 'other');
  mkdirSync(target);
  symlinkSync(target, join(f.directory, '.release'), 'dir');
  assert.throws(() => recordReadiness({ cwd: f.directory, env: f.env }), /output_directory/);
  assert.throws(() => readFileSync(join(target, 'sites-readiness.json')));
});

test('contributor CLI remains available without GitHub Actions or Sites credentials', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/sites-handoff.mjs', import.meta.url)), '--route', '--github-access', 'available', '--sites-access', 'unavailable'], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).source_work, 'continue_authorized_github_work');
  assert.equal(JSON.parse(result.stdout).publication, 'handoff_to_authorized_publisher');
});
test('contributor CLI rejects extra arguments rather than treating them as commands', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/sites-handoff.mjs', import.meta.url)), '--route', '--github-access', 'available', '--sites-access', 'unavailable', 'extra'], { encoding: 'utf8', env: {} });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
});
