import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPOSITORY, WORKFLOW_PATHS, inputFingerprint, readValidationZip, validateOriginRecord, planValidation, validateGate, recordValidation, localContext, githubClient, runPlan } from '../scripts/delivery-evidence.mjs';

const sha = char => char.repeat(40);
const actualRuntime = { nodeMajor: Number(process.versions.node.split('.')[0]), platform: process.platform, architecture: process.arch };
const css = '.document-toolbar > .document-open.primary { background:#facc15; color:#213b36; }\n';
const entries = [
  { mode: '100644', type: 'blob', path: 'scripts/delivery-evidence.mjs', sha: sha('a') },
  { mode: '100644', type: 'blob', path: 'package-lock.json', sha: sha('b') },
  { mode: '100644', type: 'blob', path: 'src/style.css', sha: sha('c') },
];
const fingerprint = inputFingerprint(entries);
const context = { runId: '999', testedCommit: sha('d'), tree: sha('e'), fingerprint, runtime: actualRuntime, entries };
const workflowIds = { [WORKFLOW_PATHS[0]]: 17, [WORKFLOW_PATHS[1]]: 18, [WORKFLOW_PATHS[2]]: 19 };

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(value, { name = 'validation.json', method = 8, flags = 0x800, mode = 0x81a4, corrupt = false, declaredSize } = {}) {
  const plain = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
  const packed = method === 8 ? deflateRawSync(plain) : plain;
  const filename = Buffer.from(name), crc = crc32(plain);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(declaredSize ?? plain.length, 22); local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(flags, 8); central.writeUInt16LE(method, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(declaredSize ?? plain.length, 24); central.writeUInt16LE(filename.length, 28); central.writeUInt32LE((mode * 65536) >>> 0, 38);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + filename.length, 12); end.writeUInt32LE(local.length + filename.length + packed.length, 16);
  const result = Buffer.concat([local, filename, packed, central, filename, end]);
  if (corrupt) result[local.length + filename.length] ^= 0x08;
  return result;
}
function origin({ tree = context.tree, mode = 'full' } = {}) {
  const run = { id: 100, run_attempt: 1, workflow_id: 17, path: WORKFLOW_PATHS[0], repository: { full_name: REPOSITORY }, head_repository: { full_name: REPOSITORY }, status: 'completed', conclusion: 'success', event: 'push', head_sha: sha('a') };
  const record = { schemaVersion: 1, repository: REPOSITORY, workflowPath: run.path, runId: '100', runAttempt: '1', testedCommit: sha('a'), tree, fingerprint, runtime: actualRuntime, mode, ...(mode === 'presentation' ? { baselineOrigin: '99' } : {}) };
  const artifact = { id: 44, name: `validation-${tree}-${fingerprint}`, expired: false, size_in_bytes: 500, workflow_run: { id: 100 } };
  const commit = { sha: record.testedCommit, tree: { sha: tree }, parents: [] };
  return { run, record, artifact, commit, entries };
}
function clientFixture(value, mutate = () => {}) {
  const data = structuredClone(value); mutate(data);
  const calls = [];
  return {
    calls,
    async json(path) {
      calls.push(path);
      if (path.endsWith('/actions/workflows/collaboration.yml')) return { id: 17, path: WORKFLOW_PATHS[0] };
      if (path.endsWith('/actions/workflows/site-release.yml')) return { id: 18, path: WORKFLOW_PATHS[1] };
      if (path.endsWith('/actions/workflows/pr-base-change.yml')) return { id: 19, path: WORKFLOW_PATHS[2] };
      if (path.endsWith('/actions/runs?status=success&per_page=30')) return { workflow_runs: [data.run] };
      if (path.endsWith('/actions/runs/100/artifacts?per_page=100')) return { total_count: data.artifacts?.length ?? 1, artifacts: data.artifacts ?? [data.artifact] };
      if (path.endsWith('/git/commits/' + data.record.testedCommit)) return data.commit;
      if (path.endsWith('/commits/' + data.run.head_sha + '/pulls?per_page=100')) return data.associated ?? [];
      if (data.actualMerge && path.endsWith('/git/commits/' + data.actualMerge.sha)) return data.actualMerge;
      if (path.endsWith('/git/trees/' + data.commit.tree.sha + '?recursive=1')) return { sha: data.commit.tree.sha, truncated: data.truncated ?? false, tree: data.entries };
      if (path.endsWith('/git/blobs/' + sha('c'))) return { sha: sha('c'), encoding: 'base64', size: Buffer.byteLength(css), content: Buffer.from(css).toString('base64') };
      throw new Error('Unexpected fixture API path');
    },
    async archive() { calls.push('archive'); return data.zip ?? zip(data.record); },
  };
}

test('fingerprint ignores only regular CSS content and covers every other tracked input and runtime', () => {
  assert.equal(inputFingerprint(entries.map(e => e.path === 'src/style.css' ? { ...e, sha: sha('d') } : e)), fingerprint);
  for (const path of ['package-lock.json', 'scripts/delivery-evidence.mjs']) assert.notEqual(inputFingerprint(entries.map(e => e.path === path ? { ...e, sha: sha('e') } : e)), fingerprint);
  assert.notEqual(inputFingerprint(entries.map(e => e.path === 'src/style.css' ? { ...e, mode: '120000' } : e)), fingerprint);
  assert.notEqual(inputFingerprint(entries, { ...actualRuntime, nodeMajor: actualRuntime.nodeMajor + 1 }), fingerprint);
  assert.equal(inputFingerprint([...entries].reverse()), fingerprint);
});

test('ZIP accepts only bounded regular validation.json with verified CRC and size', () => {
  assert.deepEqual(readValidationZip(zip({ schemaVersion: 1 })), { schemaVersion: 1 });
  assert.deepEqual(readValidationZip(zip({ ok: true }, { method: 0 })), { ok: true });
  for (const options of [{ name: '../validation.json' }, { name: 'nested/validation.json' }, { flags: 1 }, { flags: 64 }, { mode: 0xa1ff }, { declaredSize: 100000 }, { corrupt: true }]) assert.throws(() => readValidationZip(zip({ ok: true }, options)));
  const duplicate = zip({ ok: true }); duplicate.writeUInt16LE(2, duplicate.length - 14); duplicate.writeUInt16LE(2, duplicate.length - 12);
  assert.throws(() => readValidationZip(duplicate));
  assert.throws(() => readValidationZip(zip('[')));
  assert.throws(() => readValidationZip(Buffer.alloc(1024 * 1024 + 1)));
});

test('origin requires successful exact workflow/run/attempt/repository and source tree', () => {
  const value = origin();
  assert.equal(validateOriginRecord(value.record, { ...value, context, workflowIds }), value.record);
  for (const mutate of [v => v.run.conclusion = 'failure', v => v.run.status = 'in_progress', v => v.run.run_attempt = 2, v => v.run.head_repository.full_name = 'other/repo', v => v.run.workflow_id = 999, v => v.commit.tree.sha = sha('f'), v => v.record.fingerprint = '0'.repeat(64), v => v.record.mode = 'reuse', v => v.artifact.expired = true, v => v.run.head_sha = sha('f')]) {
    const candidate = structuredClone(value); mutate(candidate);
    assert.throws(() => validateOriginRecord(candidate.record, { ...candidate, context, workflowIds }));
  }
});

test('PR origin binds tested merge parents to recorded GitHub base and head', () => {
  const value = origin();
  value.run.event = 'pull_request'; value.run.head_sha = sha('d');
  value.run.pull_requests = [{ head: { sha: sha('d') }, base: { sha: sha('c') } }];
  value.commit.parents = [{ sha: sha('c') }, { sha: sha('d') }];
  assert.doesNotThrow(() => validateOriginRecord(value.record, { ...value, context, workflowIds }));
  value.commit.parents[0].sha = sha('f');
  assert.throws(() => validateOriginRecord(value.record, { ...value, context, workflowIds }));
});

test('closed PR with absent run metadata binds the actual server-confirmed merge tree and parents', async () => {
  const candidate = origin();
  candidate.run.event = 'pull_request'; candidate.run.head_sha = sha('d'); candidate.run.pull_requests = [];
  candidate.commit.parents = [{ sha: sha('c') }, { sha: sha('d') }];
  candidate.associated = [{ merged_at: '2026-11-11T00:00:00Z', merge_commit_sha: sha('f'), head: { sha: sha('d'), repo: { full_name: REPOSITORY } }, base: { repo: { full_name: REPOSITORY } } }];
  candidate.actualMerge = { sha: sha('f'), tree: { sha: context.tree }, parents: structuredClone(candidate.commit.parents) };
  assert.equal((await planValidation({ context, client: clientFixture(candidate), currentCss: css })).mode, 'reuse');
  assert.equal((await planValidation({ context, client: clientFixture(candidate, v => v.actualMerge.tree.sha = sha('f')), currentCss: css })).mode, 'full');
  assert.equal((await planValidation({ context, client: clientFixture(candidate, v => v.actualMerge.parents[0].sha = sha('f')), currentCss: css })).mode, 'full');
  assert.equal((await planValidation({ context, client: clientFixture(candidate, v => v.associated = []), currentCss: css })).mode, 'full');
});

test('identical validated tree reuses an actual full or presentation origin', async () => {
  for (const mode of ['full', 'presentation']) {
    const result = await planValidation({ context, client: clientFixture(origin({ mode })), currentCss: css });
    assert.equal(result.mode, 'reuse'); assert.equal(result.origin_run_id, '100');
  }
});

test('only covered literal colors against verified full baseline select presentation', async () => {
  const base = origin({ tree: sha('f') });
  const changed = css.replace('#facc15', '#fde047');
  assert.equal((await planValidation({ context, client: clientFixture(base), currentCss: changed })).mode, 'presentation');
  assert.equal((await planValidation({ context, client: clientFixture(origin({ tree: sha('f'), mode: 'presentation' })), currentCss: changed })).mode, 'full');
  assert.equal((await planValidation({ context, client: clientFixture(base), currentCss: changed.replace('background', 'display') })).mode, 'full');
});

test('untrusted, ambiguous, truncated, mismatching or unavailable evidence falls back to full', async () => {
  const mutations = [v => v.run.conclusion = 'failure', v => v.artifact.expired = true, v => v.artifacts = [v.artifact, { ...v.artifact, id: 45 }], v => v.truncated = true, v => v.record.tree = sha('f'), v => v.entries[0].sha = sha('f'), v => v.record.runAttempt = '2', v => v.zip = zip('invalid')];
  for (const mutate of mutations) assert.equal((await planValidation({ context, client: clientFixture(origin(), mutate), currentCss: css })).mode, 'full');
  assert.equal((await planValidation({ context, client: { json: async () => { throw new Error('network'); } }, currentCss: css })).mode, 'full');
  assert.equal((await planValidation({ context, client: clientFixture(origin()), maximumCandidates: 0, currentCss: css })).mode, 'full');
});

const gate = { PLAN_RESULT: 'success', VALIDATION_MODE: 'full', TARGET_TREE: context.tree, POLICY_FINGERPRINT: fingerprint, CORE_RESULT: 'success', DEMO_RESULT: 'success', AUTH_RESULT: 'success', POSTGRES_RESULT: 'success', PRESENTATION_RESULT: 'skipped' };
test('gate rejects failed/cancelled/skipped required work and missing plan', () => {
  assert.equal(validateGate(gate), 'full');
  for (const key of ['PLAN_RESULT', 'CORE_RESULT', 'DEMO_RESULT', 'AUTH_RESULT', 'POSTGRES_RESULT']) for (const result of ['failure', 'cancelled', 'skipped', undefined]) assert.throws(() => validateGate({ ...gate, [key]: result }));
  assert.equal(validateGate({ ...gate, VALIDATION_MODE: 'presentation', PRESENTATION_RESULT: 'success', ORIGIN_RUN_ID: '100', CORE_RESULT: 'skipped' }), 'presentation');
  assert.throws(() => validateGate({ ...gate, VALIDATION_MODE: 'presentation', PRESENTATION_RESULT: 'skipped', ORIGIN_RUN_ID: '100' }));
  assert.equal(validateGate({ ...gate, VALIDATION_MODE: 'reuse', ORIGIN_RUN_ID: '100', CORE_RESULT: 'skipped' }), 'reuse');
  assert.throws(() => validateGate({ ...gate, VALIDATION_MODE: 'reuse', ORIGIN_RUN_ID: '' }));
});

function fakeGit(_command, args) {
  if (args[0] === 'rev-parse') return (args.at(-1) === 'HEAD' ? context.testedCommit : context.tree) + '\n';
  if (args[0] === 'status') return '';
  if (args[0] === 'ls-tree') return entries.map(e => `${e.mode} ${e.type} ${e.sha}\t${e.path}\0`).join('');
  throw new Error('Unexpected fixture command');
}
const actionEnv = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPOSITORY, GITHUB_SHA: context.testedCommit, GITHUB_RUN_ID: '999', GITHUB_RUN_ATTEMPT: '1', GITHUB_WORKFLOW_REF: REPOSITORY + '/' + WORKFLOW_PATHS[0] + '@refs/pull/9/merge' };
test('base-change caller is accepted and discovered as a fixed validation workflow', async () => {
  const env = { ...actionEnv, GITHUB_WORKFLOW_REF: REPOSITORY + '/' + WORKFLOW_PATHS[2] + '@refs/pull/9/merge' };
  assert.equal(localContext({ env, git: fakeGit }).workflowPath, WORKFLOW_PATHS[2]);
  const candidate = origin();
  candidate.run.path = WORKFLOW_PATHS[2]; candidate.run.workflow_id = 19;
  candidate.record.workflowPath = WORKFLOW_PATHS[2];
  assert.equal((await planValidation({ context, client: clientFixture(candidate), currentCss: css })).mode, 'reuse');
});
test('isolated gate records actual checkout identity once; reuse never creates a new origin', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'delivery-evidence-'));
  try {
    const result = recordValidation({ cwd, env: { ...actionEnv, ...gate }, git: fakeGit });
    assert.equal(result.testedCommit, context.testedCommit); assert.equal(result.mode, 'full');
    assert.equal(JSON.parse(readFileSync(join(cwd, '.release/validation.json'), 'utf8')).tree, context.tree);
    assert.throws(() => recordValidation({ cwd, env: { ...actionEnv, ...gate }, git: fakeGit }));
    assert.throws(() => recordValidation({ cwd, env: { ...actionEnv, ...gate, TARGET_TREE: sha('f') }, git: fakeGit }));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  const reused = mkdtempSync(join(tmpdir(), 'delivery-reuse-'));
  try {
    assert.equal(recordValidation({ cwd: reused, env: { ...actionEnv, ...gate, VALIDATION_MODE: 'reuse', ORIGIN_RUN_ID: '100' }, git: fakeGit }).recorded, false);
    assert.equal(existsSync(join(reused, '.release/validation.json')), false);
  } finally { rmSync(reused, { recursive: true, force: true }); }
  assert.throws(() => localContext({ env: { ...actionEnv, GITHUB_SHA: sha('f') }, git: fakeGit }));
});

test('artifact redirect does not forward API credentials and rejects foreign destinations', async () => {
  const calls = [];
  const client = githubClient({ token: 'synthetic-only', fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? new Response(null, { status: 302, headers: { location: 'https://synthetic.blob.core.windows.net/artifact?sig=synthetic' } }) : new Response(zip({ ok: true }));
  } });
  assert.deepEqual(readValidationZip(await client.archive(44)), { ok: true });
  assert.equal(calls[0].options.headers.Authorization, 'Bearer synthetic-only');
  assert.equal(calls[1].options.headers, undefined);
  const denied = githubClient({ token: 'synthetic-only', fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://attacker.invalid/a' } }) });
  await assert.rejects(() => denied.archive(44));
});

test('force full bypasses candidate API entirely, even with a token', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'delivery-force-'));
  let calls = 0;
  try {
    const result = await runPlan({ cwd, env: { ...actionEnv, FORCE_FULL: 'true', GITHUB_TOKEN: 'synthetic-only' }, git: fakeGit, fetchImpl: async () => { calls++; throw new Error('Must not call'); } });
    assert.equal(result.mode, 'full'); assert.equal(result.reason, 'explicit_force_full'); assert.equal(calls, 0);
    assert.equal(JSON.parse(readFileSync(join(cwd, '.release/validation-plan.json'), 'utf8')).mode, 'full');
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
