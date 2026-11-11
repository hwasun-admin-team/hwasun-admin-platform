import { readFile, mkdir, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'public/receipt-ocr');
const files = [
 ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
 ['tesseract.js/LICENSE.md', 'licenses/tesseract.js.LICENSE.md'],
 ['tesseract.js-core/LICENSE', 'licenses/tesseract.js-core.LICENSE'],
 ...['eng', 'kor'].flatMap(lang => [[`@tesseract.js-data/${lang}/package.json`, `licenses/${lang}.package.json`], [`@tesseract.js-data/${lang}/README.md`, `licenses/${lang}.README.md`]]),
 ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map(name => [`tesseract.js-core/${name}.wasm.js`, `core/${name}.wasm.js`]),
 ...['eng', 'kor'].map(lang => [`@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`, `lang/${lang}.traineddata.gz`]),
];
const expected = { 'tesseract.js': '7.0.0', 'tesseract.js-core': '7.0.0', '@tesseract.js-data/eng': '1.0.0', '@tesseract.js-data/kor': '1.0.0' };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function ordinary(path) { if ((await lstat(path)).isSymbolicLink()) throw new Error('OCR assets cannot be symlinks'); }
async function atomic(path, bytes) {
 await mkdir(dirname(path), { recursive: true });
 const temporary = path + '.' + randomUUID() + '.tmp';
 try { await writeFile(temporary, bytes); await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
}
for (const [name, version] of Object.entries(expected)) {
 const pkg = JSON.parse(await readFile(resolve(root, 'node_modules', name, 'package.json'), 'utf8'));
 if (pkg.version !== version) throw new Error('OCR package version does not match the approved lockfile');
}
// The upstream .wasm.js distributions embed WASM; separate .wasm copies are unused.
for (const name of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
 const obsolete = resolve(target, 'core', name + '.wasm');
 try { await ordinary(obsolete); await rm(obsolete); } catch(error) { if(error.code !== 'ENOENT') throw error; }
}
const inventory = [];
for (const [source, name] of files) {
 const sourcePath = resolve(root, 'node_modules', source), path = resolve(target, name);
 await ordinary(sourcePath);
 const bytes = await readFile(sourcePath), sha256 = hash(bytes);
 if (bytes.length > 16 * 1024 * 1024) throw new Error('OCR asset exceeds its size bound');
 let current = false;
 try { await ordinary(path); current = hash(await readFile(path)) === sha256; } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (!current) await atomic(path, bytes);
 inventory.push({ path: name, size: bytes.length, sha256 });
}
await atomic(resolve(target, 'build-manifest.json'), JSON.stringify({ schemaVersion: 1, packages: expected, files: inventory }, null, 2) + '\n');
console.log('영수증 OCR: 고정된 로컬 worker·WASM·한국어/영어 데이터를 준비했습니다.');
