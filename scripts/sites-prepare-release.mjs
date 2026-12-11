// Prepare one immutable archive for the existing native Sites save/deploy contract.
// This runner does not grant publication access, verify GitHub CI, or call a private API.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, lstat, readdir, realpath, mkdir, open, rm } from 'node:fs/promises';
import { resolve, dirname, parse, relative, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SITE_TARGET, runSiteGit, gitEnvironment } from './sites-source.mjs';
import { buildSettings, packageSite, staticFiles, verifyArchivedReceiptOcr } from './sites-package.mjs';

const SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GITHUB_REMOTE = 'https://github.com/hwasun-admin-team/hwasun-admin-platform.git';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export class SitePrepareError extends Error {
  constructor(phase) { super(`Site release preparation stopped: ${phase}.`); this.phase = phase; }
}
const stop = phase => { throw new SitePrepareError(phase); };

async function safePath(value, phase, { existing = false } = {}) {
  if (typeof value !== 'string' || !isAbsolute(value) || resolve(value) !== value || /[\x00-\x1f]/.test(value) || !['/workspace/', '/tmp/'].some(prefix => value.startsWith(prefix))) stop(phase);
  for (let cursor = value; cursor !== parse(cursor).root; cursor = dirname(cursor)) {
    try { if ((await lstat(cursor)).isSymbolicLink()) stop(phase); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (existing && ((await realpath(value)) !== value || !(await lstat(value)).isDirectory())) stop(phase);
  return value;
}

export function preparationArguments(args) {
  const keys = ['--github-checkout', '--github-sha', '--expected-sites-sha', '--checkout', '--archive'];
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!keys.includes(args[i]) || !args[i + 1] || Object.hasOwn(values, args[i])) stop('arguments');
    values[args[i]] = args[i + 1];
  }
  if (Object.keys(values).length !== keys.length || !SHA.test(values['--github-sha']) || !SHA.test(values['--expected-sites-sha'])) stop('arguments');
  return { githubCheckout: values['--github-checkout'], githubSha: values['--github-sha'], expectedSitesSha: values['--expected-sites-sha'], checkout: values['--checkout'], archive: values['--archive'] };
}

export function connectedBuildEnvironment(input, settings) {
  const env = { ...input };
  for (const key of Object.keys(env)) if (key.startsWith('VITE_')) delete env[key];
  for (const key of ['CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN', 'SITES_TOKEN']) delete env[key];
  return { ...env, ...settings, CI: 'true', VITE_DATA_MODE: 'supabase', VITE_COLLABORATION_PREVIEW: 'false' };
}

export async function prepareDependencies({ checkout, spawn = spawnSync, env = process.env }) {
  const files = ['package.json', 'package-lock.json'];
  for (const file of files) {
    await safePath(join(checkout, file), 'dependency_inputs');
    if (!(await lstat(join(checkout, file))).isFile()) stop('dependency_inputs');
  }
  const [packageText, lockText] = await Promise.all(files.map(file => readFile(join(checkout, file), 'utf8')));
  let manifest;
  try { manifest = JSON.parse(packageText); JSON.parse(lockText); } catch { stop('dependency_inputs'); }
  const names = [...new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})])];
  if (names.some(name => !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(name))) stop('dependency_inputs');
  const fingerprint = hash(JSON.stringify({ packageText, lockText, node: process.versions.node, platform: process.platform, arch: process.arch }));
  const stampPath = join(checkout, 'node_modules/.cache/hwasun-sites-dependencies.json');
  await safePath(stampPath, 'dependency_stamp');
  let stamp;
  try { stamp = JSON.parse(await readFile(stampPath, 'utf8')); } catch { /* Missing or stale cache needs installation. */ }
  const installed = (await Promise.all(names.map(name => exists(join(checkout, 'node_modules', name, 'package.json'))))).every(Boolean);
  if (installed && stamp?.schemaVersion === 1 && stamp?.kind === 'sites_dependency_install' && stamp?.fingerprint === fingerprint) return { reused: true, fingerprint };
  const childEnv = { ...env, CI: 'true' };
  for (const name of Object.keys(childEnv)) if (name.startsWith('VITE_')) delete childEnv[name];
  for (const name of ['CLOUDFLARE_API_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN', 'SITES_TOKEN']) delete childEnv[name];
  // npm's inherited default cache may be outside the writable workspace. Keep
  // this cache outside node_modules (npm ci replaces it) and give CLI precedence
  // over inherited npm_config_cache without changing HOME or global npm settings.
  const cachePath = join(checkout, '.cache/npm');
  await safePath(cachePath, 'dependency_cache');
  await mkdir(cachePath, { recursive: true, mode: 0o700 });
  await safePath(cachePath, 'dependency_cache', { existing: true });
  const probePath = join(cachePath, '.write-check-' + randomUUID());
  let probe;
  try { probe = await open(probePath, 'wx', 0o600); }
  catch { stop('dependency_cache'); }
  await probe.close();
  await rm(probePath);
  let r;
  try { r = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--include=dev', '--no-audit', '--no-fund', '--cache', cachePath], { cwd: checkout, env: childEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000, maxBuffer: 8 * 1024 * 1024 }); }
  catch { stop('dependency_install'); }
  if (r?.error || r?.status !== 0 || !(await Promise.all(names.map(name => exists(join(checkout, 'node_modules', name, 'package.json'))))).every(Boolean)) stop('dependency_install');
  await safePath(stampPath, 'dependency_stamp');
  await mkdir(dirname(stampPath), { recursive: true });
  await writeFile(stampPath, JSON.stringify({ schemaVersion: 1, kind: 'sites_dependency_install', fingerprint }) + '\n', { mode: 0o600 });
  return { reused: false, fingerprint };
}

function command(spawn, cwd, env, args, phase, allowed = [0]) {
  let r;
  try { r = spawn('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 8 * 1024 * 1024 }); }
  catch { stop(phase); }
  if (r?.error || !allowed.includes(r?.status)) stop(phase);
  return { code: r.status, text: typeof r.stdout === 'string' ? r.stdout.trim() : '' };
}

async function exists(path) { try { await lstat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
const environmentFile = name => name !== '.env.example' && /^\.env(?:\.|$)/.test(name);
function nested(parent, child) { const part = relative(parent, child); return part === '' || (!isAbsolute(part) && !part.startsWith('../')); }

async function preparationPaths({ githubCheckout, checkout, archive }) {
  await safePath(githubCheckout, 'github_checkout', { existing: true });
  await safePath(checkout, 'sites_checkout');
  await safePath(archive, 'archive');
  if (nested(githubCheckout, checkout) || nested(checkout, githubCheckout) || nested(checkout, archive) || nested(githubCheckout, archive)) stop('separate_paths');
}

function archivedJson(archive, entry) {
  // Read only fixed, small metadata entries. Never extract the archive to a checkout.
  const result = spawnSync('tar', ['-xOzf', archive, '--', entry], {
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 15000,
    maxBuffer: 64 * 1024,
  });
  if (result.status !== 0 || result.error) stop('archived_release_metadata');
  try { return JSON.parse(result.stdout); } catch { stop('archived_release_metadata'); }
}

async function cachedArchive({ recordPath, archive, checkout, githubSha, sourceTree, sitesSha, settingsFingerprint, settings }) {
  const archiveExists = await exists(archive), recordExists = await exists(recordPath);
  if (!archiveExists && !recordExists) return null;
  // An archive may already be referenced by a saved Site version; never replace it.
  if (!archiveExists || !recordExists || !(await lstat(archive)).isFile() || !(await lstat(recordPath)).isFile()) stop('existing_archive');
  let record;
  try { record = JSON.parse(await readFile(recordPath, 'utf8')); } catch { stop('preparation_record'); }
  if (record?.schemaVersion !== 1 || record.kind !== 'sites_prepared_release' || record.project_id !== SITE_TARGET.projectId ||
      record.githubSha !== githubSha || record.sourceTree !== sourceTree || record.commit_sha !== sitesSha ||
      record.settingsFingerprint !== settingsFingerprint || !SHA256.test(record.asset_hash ?? '') ||
      !Number.isSafeInteger(record.file_count) || record.file_count < 2 || record.archive_sha256 !== hash(await readFile(archive))) stop('preparation_record');

  const dist = join(checkout, 'dist');
  let release;
  if (await exists(dist)) {
    const files = await staticFiles(dist);
    if (hash(JSON.stringify(files)) !== record.asset_hash || files.length !== record.file_count) stop('cached_assets_changed');
    release = JSON.parse(await readFile(join(dist, 'release.json'), 'utf8'));
    const code = (await Promise.all(files.filter(file => /\.(?:js|html)$/.test(file.path)).map(file => readFile(join(dist, file.path), 'utf8')))).join('\n');
    if (!code.includes(settings.VITE_SUPABASE_URL) || !code.includes(settings.VITE_SUPABASE_PUBLISHABLE_KEY)) stop('cached_connection');
  } else {
    // The original preparation record pins the complete bytes and public build settings.
    const hosting = archivedJson(archive, '.openai/hosting.json');
    if (hosting?.project_id !== SITE_TARGET.projectId || hosting.static?.directory !== 'dist') stop('archived_release_metadata');
    release = archivedJson(archive, 'dist/release.json');
  }
  if (release?.schemaVersion !== 1 || release.kind !== 'build_source_record' ||
      release.repository !== 'hwasun-admin-team/hwasun-admin-platform' || release.projectId !== SITE_TARGET.projectId ||
      release.githubSha !== githubSha || release.sitesSha !== sitesSha || release.sourceTree !== sourceTree) stop('cached_release_source');
  try { verifyArchivedReceiptOcr(archive, release.receiptOcrManifest); }
  catch { stop('cached_receipt_ocr_assets'); }
  return { project_id: record.project_id, commit_sha: record.commit_sha, archive, archive_sha256: record.archive_sha256, asset_hash: record.asset_hash, file_count: record.file_count };
}

export async function prepareSiteRelease(options) {
  await preparationPaths(options);
  const locks = [
    { path: options.checkout + '.release-lock', phase: 'release_lock_held' },
    { path: options.archive + '.release-lock', phase: 'archive_lock_held' },
  ], held = [];
  for (const { path } of locks) await safePath(path, 'release_lock');
  try {
    for (const entry of locks) {
      await mkdir(dirname(entry.path), { recursive: true, mode: 0o700 });
      let handle;
      try { handle = await open(entry.path, 'wx', 0o600); } catch { stop(entry.phase); }
      held.push({ ...entry, handle });
    }
    return await prepareUnlocked(options);
  } finally {
    for (const { path, handle } of held.reverse()) { await handle.close(); await rm(path, { force: true }); }
  }
}

async function prepareUnlocked({ githubCheckout, githubSha, expectedSitesSha, checkout, archive, credential, settings: rawSettings, spawn = spawnSync, env = process.env, now = Date.now(), onStage = async () => {} }) {
  if (!SHA.test(githubSha) || !SHA.test(expectedSitesSha)) stop('source_sha');
  const settings = buildSettings(rawSettings);
  const recordPath = archive + '.prepare.json';
  await safePath(recordPath, 'preparation_record_path');
  const localEnv = gitEnvironment({ authMode: 'work_proxy' }, env);
  const source = (args, phase, allowed) => command(spawn, githubCheckout, localEnv, args, phase, allowed);
  if (source(['rev-parse', '--show-toplevel'], 'github_repository').text !== githubCheckout || source(['remote', 'get-url', '--all', 'origin'], 'github_origin').text !== GITHUB_REMOTE) stop('github_origin');
  if (source(['status', '--porcelain=v1', '--untracked-files=all'], 'github_status').text) stop('dirty_github_checkout');
  if (source(['cat-file', '-t', githubSha], 'github_commit').text !== 'commit') stop('github_commit');
  const sourceTree = source(['rev-parse', `${githubSha}^{tree}`], 'github_tree').text;
  if (!SHA.test(sourceTree) || source(['rev-parse', 'HEAD^{tree}'], 'github_head_tree').text !== sourceTree) stop('github_source_changed');
  if (source(['ls-tree', '--name-only', '-z', githubSha], 'github_environment_files').text.split('\0').some(environmentFile)) stop('github_environment_file');
  let manifest;
  try { manifest = JSON.parse(source(['show', `${githubSha}:.openai/hosting.json`], 'github_manifest').text); } catch { stop('github_manifest'); }
  if (manifest.project_id !== SITE_TARGET.projectId || manifest.static?.directory !== 'dist') stop('github_manifest');
  const opened = await runSiteGit({ operation: 'open', projectId: SITE_TARGET.projectId, checkout, credential, spawn, env, now });
  const mirror = (args, phase, allowed) => command(spawn, checkout, localEnv, args, phase, allowed);
  // Refuse ignored env files as well as tracked/untracked files checked by runSiteGit.
  if ((await readdir(checkout)).some(environmentFile)) stop('local_environment_file');
  const syncMessage = `Sync verified GitHub source ${githubSha}`;
  const ownSync = ref => {
    if (mirror(['rev-parse', `${ref}^{tree}`], 'resume_tree').text !== sourceTree) return false;
    if (mirror(['log', '-1', '--format=%s', ref], 'resume_message').text !== syncMessage) return false;
    return mirror(['rev-list', '--parents', '-n', '1', ref], 'resume_parent').text === `${ref} ${expectedSitesSha}`;
  };
  if (opened.remote_sha !== expectedSitesSha && !ownSync(opened.remote_sha)) stop('unexpected_sites_remote');
  if (opened.commit_sha !== opened.remote_sha && !ownSync(opened.commit_sha)) stop('unexpected_sites_checkout');
  if (opened.commit_sha !== opened.remote_sha && opened.remote_sha !== expectedSitesSha) stop('unexpected_sites_checkout');
  mirror(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', githubCheckout, githubSha], 'source_import');
  if (opened.tree_sha !== sourceTree) {
    if (opened.commit_sha !== expectedSitesSha || opened.remote_sha !== expectedSitesSha) stop('unexpected_sites_checkout');
    mirror(['read-tree', '--reset', '-u', githubSha], 'source_tree_import');
    mirror(['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Hwasun site release', '-c', 'user.email=release@hwasun.invalid', 'commit', '--quiet', '-m', syncMessage], 'source_commit');
  }
  if (mirror(['rev-parse', 'HEAD^{tree}'], 'imported_tree').text !== sourceTree) stop('imported_tree');
  if ((await readdir(checkout)).some(environmentFile)) stop('local_environment_file');
  const pushed = await runSiteGit({ operation: 'push', projectId: SITE_TARGET.projectId, checkout, credential, spawn, env, now });
  if (pushed.tree_sha !== sourceTree || pushed.commit_sha !== pushed.remote_sha) stop('pushed_source');
  const settingsFingerprint = hash(JSON.stringify(settings));
  let packaged = await cachedArchive({ recordPath, archive, checkout, githubSha, sourceTree, sitesSha: pushed.commit_sha, settingsFingerprint, settings });
  const reusedArchive = packaged !== null;
  let dependencyInstall = { skipped: 'verified_archive_reused' };
  if (!packaged) {
    dependencyInstall = await prepareDependencies({ checkout, spawn, env });
    await onStage('before_build');
    const run = (cmd, args, options) => spawn(cmd, args, { ...options, env: connectedBuildEnvironment(options.env, settings) });
    packaged = await packageSite({ archive, settings, githubSha, root: checkout, run });
    const record = { schemaVersion: 1, kind: 'sites_prepared_release', ...packaged, githubSha, sourceTree, settingsFingerprint };
    await writeFile(recordPath, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  if (source(['status', '--porcelain=v1', '--untracked-files=all'], 'github_recheck').text || source(['rev-parse', 'HEAD^{tree}'], 'github_recheck').text !== sourceTree) stop('github_source_changed');
  return {
    ...packaged, githubSha, sourceTree, preparation_record: recordPath, reused_archive: reusedArchive, dependency_install: dependencyInstall,
    state: 'awaiting_native_publication', ci_verification: 'publisher_must_verify_trusted_github_evidence',
    next: {
      save_tool: 'sites_save_site_version', save_arguments: { project_id: SITE_TARGET.projectId, commit_sha: packaged.commit_sha, archive },
      verify_live_command: ['npm', 'run', 'sites:verify-live', '--', '--record', recordPath],
      after_save: 'Use the exact returned saved version ID with the native deployment operation for the current audience; preserve pending deployment IDs when resuming.',
    },
  };
}

async function hiddenInput() {
  let terminal;
  if (process.stdin.isTTY) {
    terminal = spawnSync('stty', ['-g'], { stdio: ['inherit', 'pipe', 'pipe'], encoding: 'utf8' });
    if (terminal.status !== 0 || !/^[a-f0-9:;]+$/i.test(terminal.stdout.trim()) || spawnSync('stty', ['-echo'], { stdio: ['inherit', 'ignore', 'ignore'] }).status !== 0) stop('terminal');
  }
  try {
    process.stdout.write('Ready for Sites release JSON on stdin (input is hidden).\n');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk.toString('utf8');
      if (input.length > 65536) stop('input');
      const index = input.indexOf('\n');
      if (index >= 0) { try { return JSON.parse(input.slice(0, index)); } catch { stop('input'); } }
    }
    stop('input');
  } finally { if (terminal) spawnSync('stty', [terminal.stdout.trim()], { stdio: ['inherit', 'ignore', 'ignore'] }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let input;
  try {
    const args = preparationArguments(process.argv.slice(2));
    input = await hiddenInput();
    console.log(JSON.stringify(await prepareSiteRelease({ ...args, credential: input.credential, settings: input.settings }), null, 2));
  } catch (error) {
    console.error(error instanceof SitePrepareError ? error.message : 'Site release preparation stopped; no credential or build settings were printed.');
    process.exitCode = 1;
  } finally {
    if (input?.credential) delete input.credential.token;
    if (input?.settings) delete input.settings.VITE_SUPABASE_PUBLISHABLE_KEY;
  }
}
