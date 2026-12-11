import { readFile, mkdir, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { assetDigest, receiptOcrAssetLimit, receiptOcrCoreNames, receiptOcrDirectory, receiptOcrFileSources, receiptOcrManifestPath, receiptOcrPackages } from './receipt-ocr-assets.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'public', receiptOcrDirectory);
async function ordinary(path) { if ((await lstat(path)).isSymbolicLink()) throw new Error('OCR assets cannot be symlinks'); }
async function atomic(path, bytes) {
 await mkdir(dirname(path), { recursive: true });
 const temporary = path + '.' + randomUUID() + '.tmp';
 try { await writeFile(temporary, bytes); await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
}
for (const [name, version] of Object.entries(receiptOcrPackages)) {
 const pkg = JSON.parse(await readFile(resolve(root, 'node_modules', name, 'package.json'), 'utf8'));
 if (pkg.version !== version) throw new Error('OCR package version does not match the approved lockfile');
}
// The upstream .wasm.js distributions embed WASM; separate .wasm copies are unused.
for (const name of receiptOcrCoreNames) {
 const obsolete = resolve(target, 'core', name + '.wasm');
 try { await ordinary(obsolete); await rm(obsolete); } catch(error) { if(error.code !== 'ENOENT') throw error; }
}
const inventory = [];
for (const [source, name] of receiptOcrFileSources) {
 const sourcePath = resolve(root, 'node_modules', source), path = resolve(target, name);
 await ordinary(sourcePath);
 const bytes = await readFile(sourcePath), digest = assetDigest(bytes);
 if (bytes.length > receiptOcrAssetLimit) throw new Error('OCR asset exceeds its size bound');
 let current = false;
 try { await ordinary(path); current = assetDigest(await readFile(path)).sha256 === digest.sha256; } catch (error) { if (error.code !== 'ENOENT') throw error; }
 if (!current) await atomic(path, bytes);
 inventory.push({ path: name, ...digest });
}
await atomic(resolve(root, 'public', receiptOcrManifestPath), JSON.stringify({ schemaVersion: 1, packages: receiptOcrPackages, files: inventory }, null, 2) + '\n');
console.log('영수증 OCR: 고정된 로컬 worker·WASM·한국어/영어 데이터를 준비했습니다.');
