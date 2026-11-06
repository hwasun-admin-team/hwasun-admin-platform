import { build } from 'vite';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, open, unlink, stat, mkdtemp, rm, rename } from 'node:fs/promises';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = resolve(root, 'vendor/rhwp');
const studio = resolve(vendor, 'rhwp-studio');
const outDir = resolve(root, 'public/document-editor');
const cacheDir = resolve(root, 'node_modules/.cache/hwasun-document-editor');
const lockPath = resolve(cacheDir, 'build.lock');
const expectedVersion = '0.8.7';
const csp = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'none'",
  "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function inventory(directory) {
  const files = [];
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) files.push({ path: relative(directory, child).split('\\').join('/'), sha256: digest(await readFile(child)) });
      else throw new Error('Document editor paths must contain ordinary files only');
    }
  }
  await visit(directory);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

// Every checkout has its own cache and lock. Never remove another live process's lock.
async function acquireLock() {
  await mkdir(cacheDir, { recursive: true });
  const token = randomUUID();
  const started = Date.now();
  while (true) {
    try {
      const file = await open(lockPath, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify({ pid: process.pid, token, createdAt: Date.now() })); }
      catch (error) { await unlink(lockPath); throw error; }
      finally { await file.close(); }
      return async () => {
        try {
          const owner = JSON.parse(await readFile(lockPath, 'utf8'));
          if (owner.token === token && owner.pid === process.pid) await unlink(lockPath);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const raw = await readFile(lockPath, 'utf8');
        const owner = JSON.parse(raw);
        let alive = true;
        if (Number.isInteger(owner.pid) && owner.pid > 0) {
          try { process.kill(owner.pid, 0); } catch (signalError) { if (signalError.code === 'ESRCH') alive = false; }
        }
        if (!alive && await readFile(lockPath, 'utf8') === raw) {
          await unlink(lockPath);
          continue;
        }
      } catch (readError) {
        if (readError.code === 'ENOENT') continue;
        // An owner may be writing its freshly opened file. Do not guess its identity.
        try {
          if (Date.now() - (await stat(lockPath)).mtimeMs > 120_000) throw new Error('문서 편집기 빌드 잠금의 소유자를 확인할 수 없습니다.');
        } catch (statError) { if (statError.code === 'ENOENT') continue; throw statError; }
      }
      if (Date.now() - started > 120_000) throw new Error('다른 문서 편집기 빌드가 진행 중입니다. 해당 빌드가 끝난 뒤 다시 실행해 주세요.');
      await pause(100);
    }
  }
}

async function inputFingerprint() {
  const hash = createHash('sha256');
  for (const file of await inventory(vendor)) hash.update(`${file.path}\0${file.sha256}\0`);
  for (const path of [
    'scripts/build-document-editor.mjs', 'package-lock.json', 'node_modules/vite/package.json',
    'node_modules/@rhwp/core/rhwp.js', 'node_modules/@rhwp/core/rhwp_bg.wasm',
    'node_modules/@rhwp/editor/package.json',
  ]) hash.update(`${path}\0${digest(await readFile(resolve(root, path)))}\0`);
  return hash.digest('hex');
}

async function cacheIsValid(fingerprint) {
  try {
    const manifest = JSON.parse(await readFile(resolve(outDir, 'build-manifest.json'), 'utf8'));
    if (manifest.schemaVersion !== 1 || manifest.fingerprint !== fingerprint || !Array.isArray(manifest.files)) return false;
    const actual = (await inventory(outDir)).filter(file => file.path !== 'build-manifest.json');
    return JSON.stringify(actual) === JSON.stringify(manifest.files);
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
}

async function atomicWrite(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, bytes); await rename(temporary, path); }
  finally { await rm(temporary, { force: true }); }
}

async function publishFiles(temporary, files) {
  await mkdir(outDir, { recursive: true });
  // Keep the old entry page valid until every new referenced asset exists.
  const ordered = [...files.filter(file => file.path !== 'index.html'), ...files.filter(file => file.path === 'index.html')];
  for (const file of ordered) {
    const target = resolve(outDir, file.path);
    let same = false;
    try { same = digest(await readFile(target)) === file.sha256; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!same) await atomicWrite(target, await readFile(resolve(temporary, file.path)));
  }
  const keep = new Set([...files.map(file => file.path), 'build-manifest.json']);
  for (const file of await inventory(outDir)) {
    if (!keep.has(file.path)) await unlink(resolve(outDir, file.path));
  }
}

async function main() {
  const releaseLock = await acquireLock();
  let temporary;
  try {
    for (const name of ['core', 'editor']) {
      const pkg = JSON.parse(await readFile(resolve(root, `node_modules/@rhwp/${name}/package.json`), 'utf8'));
      if (pkg.version !== expectedVersion) throw new Error(`Expected @rhwp/${name} ${expectedVersion}`);
    }
    const fingerprint = await inputFingerprint();
    if (await cacheIsValid(fingerprint)) {
      console.log('한글 문서 편집기: 검증한 로컬 빌드를 재사용합니다.');
      return;
    }
    temporary = await mkdtemp(resolve(cacheDir, 'output-'));
    await build({
      configFile: false,
      root: studio,
      base: '/document-editor/',
      publicDir: resolve(studio, 'public'),
      define: { __APP_VERSION__: JSON.stringify(expectedVersion), __RHWP_DISABLE_EXTERNAL_WEBFONTS__: 'true', __RHWP_HWPCTRL__: 'false' },
      resolve: {
        alias: [
          { find: '@/view/canvaskit-renderer', replacement: resolve(vendor, 'canvaskit-disabled.ts') },
          { find: '@wasm/rhwp.js', replacement: resolve(root, 'node_modules/@rhwp/core/rhwp.js') },
          { find: '@', replacement: resolve(studio, 'src') },
        ],
      },
      esbuild: { drop: ['console', 'debugger'] },
      plugins: [{
        name: 'hwasun-private-document-policy',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            return html
              .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" /><meta http-equiv="Content-Security-Policy" content="${csp}" /><meta name="referrer" content="no-referrer" />`)
              .replace('<link rel="apple-touch-icon" href="/icons/icon-256.png" />', '')
              .replace('<title>rhwp-studio</title>', '<title>행정망 한글 문서 편집기</title>');
          },
        },
      }],
      build: { outDir: temporary, emptyOutDir: true, target: 'es2022', sourcemap: false },
    });
    await writeFile(resolve(temporary, 'LICENSE'), await readFile(resolve(vendor, 'LICENSE')));
    await writeFile(resolve(temporary, 'THIRD_PARTY_LICENSES.md'), await readFile(resolve(vendor, 'THIRD_PARTY_LICENSES.md')));
    const files = await inventory(temporary);
    if (await inputFingerprint() !== fingerprint) throw new Error('문서 편집기 소스가 빌드 중 바뀌었습니다. 다시 빌드해 주세요.');
    await publishFiles(temporary, files);
    await atomicWrite(resolve(outDir, 'build-manifest.json'), JSON.stringify({
      schemaVersion: 1, fingerprint, editor: 'rhwp', version: expectedVersion,
      upstreamCommit: '1a76570e833917d15817415a53c09ad61ab3203f',
      documentPersistence: 'host-only', renderer: 'canvas2d', files,
    }, null, 2) + '\n');
    if (!await cacheIsValid(fingerprint)) throw new Error('문서 편집기 빌드 파일 검증에 실패했습니다.');
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true });
    await releaseLock();
  }
}

await main();
