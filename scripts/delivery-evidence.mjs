// Reuse only GitHub-confirmed, immutable validation origins. No publication credentials.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyChange } from './delivery-classification.mjs';

export const REPOSITORY = 'hwasun-admin-team/hwasun-admin-platform';
export const WORKFLOW_PATHS = ['.github/workflows/collaboration.yml', '.github/workflows/site-release.yml', '.github/workflows/pr-base-change.yml'];
const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const MAX_JSON = 4 * 1024 * 1024;
const MAX_ZIP = 1024 * 1024;
const MAX_RECORD = 64 * 1024;
const reject = () => { throw new Error('Validation evidence rejected.'); };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const runtime = () => ({ nodeMajor: Number(process.versions.node.split('.')[0]), platform: process.platform, architecture: process.arch });
const gitCall = (args, cwd, git = execFileSync) => git('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_JSON }).trimEnd();

export function inputFingerprint(entries, environment = runtime()) {
  if (!Array.isArray(entries) || !Number.isInteger(environment.nodeMajor) || environment.nodeMajor < 22 || !['linux', 'darwin', 'win32'].includes(environment.platform) || !/^[a-z0-9]+$/.test(environment.architecture)) reject();
  const leaves = entries.filter(e => e.type !== 'tree').map(e => {
    if (!['100644', '100755', '120000', '160000'].includes(e.mode) || !['blob', 'commit'].includes(e.type) || !SHA.test(e.sha ?? '') || typeof e.path !== 'string' || !e.path || e.path.includes('\0') || e.path.length > 4096) reject();
    return { mode: e.mode, type: e.type, path: e.path, sha: e.path === 'src/style.css' && e.mode === '100644' && e.type === 'blob' ? 'literal-color-values-checked-separately' : e.sha };
  }).sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  if (new Set(leaves.map(e => e.path)).size !== leaves.length) reject();
  return sha256(JSON.stringify({ schemaVersion: 1, runtime: environment, entries: leaves }));
}

export function localContext({ cwd = process.cwd(), env = process.env, git = execFileSync } = {}) {
  const commit = gitCall(['rev-parse', '--verify', 'HEAD'], cwd, git);
  const tree = gitCall(['rev-parse', '--verify', 'HEAD^{tree}'], cwd, git);
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== REPOSITORY || commit !== env.GITHUB_SHA || !SHA.test(commit) || !SHA.test(tree) || !ID.test(env.GITHUB_RUN_ID ?? '') || !ID.test(env.GITHUB_RUN_ATTEMPT ?? '')) reject();
  const workflowPath = (env.GITHUB_WORKFLOW_REF ?? '').replace(REPOSITORY + '/', '').split('@')[0];
  if (!(env.GITHUB_WORKFLOW_REF ?? '').startsWith(REPOSITORY + '/') || !WORKFLOW_PATHS.includes(workflowPath)) reject();
  if (gitCall(['status', '--porcelain=v1', '--untracked-files=no'], cwd, git)) reject();
  const entries = gitCall(['ls-tree', '-rz', '--full-tree', commit], cwd, git).split('\0').filter(Boolean).map(line => {
    const match = /^(\d{6}) (blob|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
    if (!match) reject();
    return { mode: match[1], type: match[2], sha: match[3], path: match[4] };
  });
  return { repository: REPOSITORY, testedCommit: commit, tree, fingerprint: inputFingerprint(entries), runtime: runtime(), workflowPath, runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, entries };
}

// Read exactly one small regular JSON entry, without extracting a ZIP to disk.
export function readValidationZip(bytes) {
  const b = Buffer.from(bytes);
  if (b.length < 22 || b.length > MAX_ZIP) reject();
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > b.length || end + 22 + b.readUInt16LE(end + 20) !== b.length || b.readUInt16LE(end + 4) || b.readUInt16LE(end + 6) || b.readUInt16LE(end + 8) !== 1 || b.readUInt16LE(end + 10) !== 1) reject();
  const size = b.readUInt32LE(end + 12), offset = b.readUInt32LE(end + 16);
  if (offset + size !== end || size < 46 || offset + 46 > end || b.readUInt32LE(offset) !== 0x02014b50) reject();
  const flags = b.readUInt16LE(offset + 8), method = b.readUInt16LE(offset + 10);
  const crc = b.readUInt32LE(offset + 16), compressed = b.readUInt32LE(offset + 20), inflated = b.readUInt32LE(offset + 24);
  const nameLength = b.readUInt16LE(offset + 28), extraLength = b.readUInt16LE(offset + 30), commentLength = b.readUInt16LE(offset + 32);
  const mode = b.readUInt32LE(offset + 38) >>> 16, local = b.readUInt32LE(offset + 42);
  if ((flags & ~0x0808) || ![0, 8].includes(method) || inflated > MAX_RECORD || compressed > MAX_ZIP || b.readUInt16LE(offset + 34) || (b.readUInt32LE(offset + 38) & 0x10) || (mode & 0xf000) && (mode & 0xf000) !== 0x8000 || offset + 46 + nameLength + extraLength + commentLength !== end) reject();
  if (b.subarray(offset + 46, offset + 46 + nameLength).toString('utf8') !== 'validation.json' || local + 30 > offset || b.readUInt32LE(local) !== 0x04034b50 || b.readUInt16LE(local + 6) !== flags || b.readUInt16LE(local + 8) !== method) reject();
  const localName = b.readUInt16LE(local + 26), localExtra = b.readUInt16LE(local + 28), start = local + 30 + localName + localExtra;
  if (b.subarray(local + 30, local + 30 + localName).toString('utf8') !== 'validation.json' || start + compressed > offset || start > offset) reject();
  if (!(flags & 8) && (b.readUInt32LE(local + 14) !== crc || b.readUInt32LE(local + 18) !== compressed || b.readUInt32LE(local + 22) !== inflated)) reject();
  const packed = b.subarray(start, start + compressed);
  const plain = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: MAX_RECORD });
  if (plain.length !== inflated || crc32(plain) !== crc) reject();
  let record;
  try { record = JSON.parse(plain.toString('utf8')); } catch { reject(); }
  if (!record || Array.isArray(record) || typeof record !== 'object') reject();
  return record;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function bodyBytes(response, maximum) {
  const length = Number(response.headers.get('content-length'));
  if (length > maximum) reject();
  const parts = []; let size = 0;
  if (!response.body?.getReader) reject();
  const reader = response.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maximum) { await reader.cancel(); reject(); }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts, size);
}

export function githubClient({ token, fetchImpl = fetch } = {}) {
  if (typeof token !== 'string' || !token) reject();
  const deadline = Date.now() + 20000;
  const signal = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) reject();
    return AbortSignal.timeout(Math.min(15000, remaining));
  };
  const request = async path => {
    if (!path.startsWith('/repos/' + REPOSITORY + '/') || /[\r\n]/.test(path)) reject();
    return fetchImpl('https://api.github.com' + path, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, redirect: 'manual', signal: signal() });
  };
  return {
    async json(path) {
      const response = await request(path);
      if (response.status !== 200) reject();
      return JSON.parse((await bodyBytes(response, MAX_JSON)).toString('utf8'));
    },
    async archive(id) {
      if (!ID.test(String(id))) reject();
      let response = await request(`/repos/${REPOSITORY}/actions/artifacts/${id}/zip`);
      for (let n = 0; [301, 302, 303, 307, 308].includes(response.status) && n < 3; n++) {
        const url = new URL(response.headers.get('location'));
        if (url.protocol !== 'https:' || url.username || url.password || !(url.hostname.endsWith('.blob.core.windows.net') || url.hostname.endsWith('.githubusercontent.com') || url.hostname.endsWith('.actions.githubusercontent.com'))) reject();
        // Never forward the API token to a signed artifact/CDN URL.
        response = await fetchImpl(url.href, { redirect: 'manual', signal: signal() });
      }
      if (response.status !== 200) reject();
      return bodyBytes(response, MAX_ZIP);
    },
  };
}

export function validateOriginRecord(record, { run, artifact, context, commit, entries, workflowIds, mergedBinding }) {
  if (record?.schemaVersion !== 1 || record.repository !== REPOSITORY || record.workflowPath !== run.path || !WORKFLOW_PATHS.includes(run.path) || workflowIds[run.path] !== run.workflow_id || run.repository?.full_name !== REPOSITORY || run.head_repository?.full_name !== REPOSITORY || run.status !== 'completed' || run.conclusion !== 'success' || !['pull_request', 'push', 'workflow_dispatch'].includes(run.event)) reject();
  if (String(record.runId) !== String(run.id) || String(record.runAttempt) !== String(run.run_attempt) || !ID.test(String(record.runId)) || !ID.test(String(record.runAttempt)) || !['full', 'presentation'].includes(record.mode) || !SHA.test(record.testedCommit ?? '') || !SHA.test(record.tree ?? '') || !HASH.test(record.fingerprint ?? '') || commit.sha !== record.testedCommit || commit.tree?.sha !== record.tree || record.fingerprint !== context.fingerprint || inputFingerprint(entries, record.runtime) !== record.fingerprint || JSON.stringify(record.runtime) !== JSON.stringify(context.runtime)) reject();
  if (artifact.expired || artifact.name !== `validation-${record.tree}-${record.fingerprint}` || artifact.size_in_bytes > MAX_ZIP || artifact.workflow_run && String(artifact.workflow_run.id) !== String(run.id)) reject();
  if (run.event === 'pull_request') {
    const pr = run.pull_requests?.length === 1 && run.pull_requests[0];
    const snapshotMatches = pr && pr.head?.sha === run.head_sha && SHA.test(pr.base?.sha ?? '') && commit.parents?.length === 2 && commit.parents[0].sha === pr.base.sha && commit.parents[1].sha === run.head_sha;
    // GitHub removes pull_requests metadata from some completed/merged runs.
    // In that case bind to the server-confirmed PR merge, not a guessed SHA.
    if (!snapshotMatches) {
      const merged = mergedBinding?.pullRequest, actual = mergedBinding?.commit;
      if (!merged?.merged_at || merged.head?.sha !== run.head_sha || merged.head?.repo?.full_name !== REPOSITORY || merged.base?.repo?.full_name !== REPOSITORY || actual?.sha !== merged.merge_commit_sha || actual.tree?.sha !== record.tree || commit.parents?.length !== 2 || actual.parents?.length !== 2 || commit.parents[1].sha !== run.head_sha || actual.parents.some((parent, n) => parent.sha !== commit.parents[n].sha)) reject();
    }
  } else if (record.testedCommit !== run.head_sha) reject();
  if (record.mode === 'presentation' && !ID.test(String(record.baselineOrigin ?? ''))) reject();
  return record;
}

async function mergedPrBinding(client, run, record, commit) {
  if (run.event !== 'pull_request') return undefined;
  const pr = run.pull_requests?.length === 1 && run.pull_requests[0];
  if (pr && pr.head?.sha === run.head_sha && commit.parents?.length === 2 && pr.base?.sha === commit.parents[0].sha && run.head_sha === commit.parents[1].sha) return undefined;
  const associated = await client.json(`/repos/${REPOSITORY}/commits/${run.head_sha}/pulls?per_page=100`);
  if (!Array.isArray(associated) || associated.length >= 100) reject();
  for (const pullRequest of associated.slice(0, 6)) {
    if (!pullRequest.merged_at || pullRequest.head?.sha !== run.head_sha || pullRequest.head?.repo?.full_name !== REPOSITORY || pullRequest.base?.repo?.full_name !== REPOSITORY || !SHA.test(pullRequest.merge_commit_sha ?? '')) continue;
    const actual = await client.json(`/repos/${REPOSITORY}/git/commits/${pullRequest.merge_commit_sha}`);
    if (actual.tree?.sha === record.tree && actual.parents?.length === 2 && commit.parents?.length === 2 && actual.parents.every((parent, n) => parent.sha === commit.parents[n].sha)) return { pullRequest, commit: actual };
  }
  reject();
}

async function cssAt(client, entries) {
  const entry = entries.find(e => e.path === 'src/style.css');
  if (!entry || entry.mode !== '100644' || entry.type !== 'blob') reject();
  const blob = await client.json(`/repos/${REPOSITORY}/git/blobs/${entry.sha}`);
  if (blob.sha !== entry.sha || blob.encoding !== 'base64' || blob.size > 1024 * 1024 || typeof blob.content !== 'string') reject();
  const bytes = Buffer.from(blob.content.replace(/\s/g, ''), 'base64');
  if (bytes.length !== blob.size) reject();
  return bytes.toString('utf8');
}

export async function planValidation({ context, client, currentCss, maximumCandidates = 6 } = {}) {
  const full = () => ({ schemaVersion: 1, mode: 'full', tree: context.tree, fingerprint: context.fingerprint, reason: 'no_verified_reusable_origin' });
  try {
    const workflowIds = {};
    for (const path of WORKFLOW_PATHS) {
      const workflow = await client.json(`/repos/${REPOSITORY}/actions/workflows/${path.split('/').at(-1)}`);
      if (workflow.path !== path || !ID.test(String(workflow.id))) reject();
      workflowIds[path] = workflow.id;
    }
    const result = await client.json(`/repos/${REPOSITORY}/actions/runs?status=success&per_page=30`);
    if (!Array.isArray(result.workflow_runs)) reject();
    let downloads = 0, presentation = null;
    const snapshots = new Map();
    for (const run of result.workflow_runs.slice(0, 30)) {
      if (String(run.id) === context.runId || run.status !== 'completed' || run.conclusion !== 'success' || !WORKFLOW_PATHS.includes(run.path) || workflowIds[run.path] !== run.workflow_id || run.repository?.full_name !== REPOSITORY || run.head_repository?.full_name !== REPOSITORY) continue;
      const list = await client.json(`/repos/${REPOSITORY}/actions/runs/${run.id}/artifacts?per_page=100`);
      if (!Array.isArray(list.artifacts) || list.total_count > 100) continue;
      const validations = list.artifacts.filter(a => a.name?.startsWith('validation-'));
      // One origin comes only from the isolated gate job. Extra validation uploads
      // make the run ambiguous and are never treated as proof.
      if (validations.length !== 1) continue;
      const artifact = validations[0];
      if (artifact.expired || !artifact.name.endsWith('-' + context.fingerprint) || artifact.size_in_bytes > MAX_ZIP || downloads >= Math.min(6, maximumCandidates)) continue;
      downloads++;
      try {
        const record = readValidationZip(await client.archive(artifact.id));
        if (!SHA.test(record.testedCommit ?? '')) continue;
        let snapshot = snapshots.get(record.testedCommit);
        if (!snapshot) {
          const commit = await client.json(`/repos/${REPOSITORY}/git/commits/${record.testedCommit}`);
          if (!SHA.test(commit.tree?.sha ?? '')) continue;
          const tree = await client.json(`/repos/${REPOSITORY}/git/trees/${commit.tree.sha}?recursive=1`);
          if (tree.sha !== commit.tree.sha || tree.truncated || !Array.isArray(tree.tree)) continue;
          snapshot = { commit, entries: tree.tree };
          snapshots.set(record.testedCommit, snapshot);
        }
        const mergedBinding = await mergedPrBinding(client, run, record, snapshot.commit);
        validateOriginRecord(record, { run, artifact, context, ...snapshot, workflowIds, mergedBinding });
        if (record.tree === context.tree) return { schemaVersion: 1, mode: 'reuse', tree: context.tree, fingerprint: context.fingerprint, origin_run_id: String(run.id), origin_run_attempt: String(run.run_attempt), reason: 'identical_validated_source_tree' };
        if (!presentation && record.mode === 'full' && typeof currentCss === 'string') {
          const beforeText = await cssAt(client, snapshot.entries);
          const classification = classifyChange({ changedFiles: [{ path: 'src/style.css', status: 'M' }], beforeText, afterText: currentCss });
          if (classification.lane === 'presentation') presentation = { schemaVersion: 1, mode: 'presentation', tree: context.tree, fingerprint: context.fingerprint, origin_run_id: String(run.id), origin_run_attempt: String(run.run_attempt), reason: 'covered_color_change_from_verified_full_baseline' };
        }
      } catch { /* A malformed/missing candidate is not evidence. Keep looking. */ }
    }
    return presentation ?? full();
  } catch { return full(); }
}

export function validateGate(env = process.env) {
  if (env.PLAN_RESULT !== 'success' || !['full', 'presentation', 'reuse'].includes(env.VALIDATION_MODE) || !SHA.test(env.TARGET_TREE ?? '') || !HASH.test(env.POLICY_FINGERPRINT ?? '')) reject();
  if (env.VALIDATION_MODE === 'full' && !['CORE_RESULT', 'DEMO_RESULT', 'AUTH_RESULT', 'POSTGRES_RESULT'].every(key => env[key] === 'success')) reject();
  if (env.VALIDATION_MODE === 'presentation' && (env.PRESENTATION_RESULT !== 'success' || !ID.test(env.ORIGIN_RUN_ID ?? ''))) reject();
  if (env.VALIDATION_MODE === 'reuse' && !ID.test(env.ORIGIN_RUN_ID ?? '')) reject();
  return env.VALIDATION_MODE;
}

function outputDirectory(cwd) {
  const directory = resolve(cwd, '.release');
  try { const info = lstatSync(directory); if (!info.isDirectory() || info.isSymbolicLink()) reject(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; mkdirSync(directory); }
  return directory;
}

export function recordValidation({ cwd = process.cwd(), env = process.env, git = execFileSync } = {}) {
  const mode = validateGate(env), context = localContext({ cwd, env, git });
  if (context.tree !== env.TARGET_TREE || context.fingerprint !== env.POLICY_FINGERPRINT) reject();
  if (mode === 'reuse') return { mode, origin_run_id: env.ORIGIN_RUN_ID, recorded: false };
  const { entries, ...fields } = context;
  const record = { schemaVersion: 1, ...fields, mode, ...(mode === 'presentation' ? { baselineOrigin: env.ORIGIN_RUN_ID } : {}) };
  writeFileSync(resolve(outputDirectory(cwd), 'validation.json'), JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return record;
}

export async function runPlan({ cwd = process.cwd(), env = process.env, git = execFileSync, fetchImpl = fetch } = {}) {
  const context = localContext({ cwd, env, git });
  let plan = { schemaVersion: 1, mode: 'full', tree: context.tree, fingerprint: context.fingerprint, reason: 'no_read_only_actions_access' };
  if (env.FORCE_FULL === 'true') plan.reason = 'explicit_force_full';
  else if (env.GITHUB_TOKEN || env.GH_TOKEN) {
    let currentCss;
    try { currentCss = git('git', ['show', `${context.testedCommit}:src/style.css`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_JSON }); } catch {}
    plan = await planValidation({ context, client: githubClient({ token: env.GITHUB_TOKEN || env.GH_TOKEN, fetchImpl }), currentCss });
  }
  writeFileSync(resolve(outputDirectory(cwd), 'validation-plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (env.GITHUB_OUTPUT) for (const key of ['mode', 'tree', 'fingerprint', 'origin_run_id']) appendFileSync(env.GITHUB_OUTPUT, key + '=' + (plan[key] ?? '') + '\n');
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 1 || !['plan', 'record'].includes(args[0])) reject();
    const result = args[0] === 'plan' ? await runPlan() : recordValidation();
    console.log(JSON.stringify({ mode: result.mode, tree: result.tree, fingerprint: result.fingerprint, origin_run_id: result.origin_run_id, recorded: result.recorded }));
  } catch { console.error('Validation evidence rejected; no credentials were printed.'); process.exitCode = 1; }
}
