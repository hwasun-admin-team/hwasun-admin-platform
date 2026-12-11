import { createHash } from 'node:crypto';

const languages = ['eng', 'kor'];
export const receiptOcrCoreNames = ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'];
export const receiptOcrPackages = { 'tesseract.js': '7.0.0', 'tesseract.js-core': '7.0.0', '@tesseract.js-data/eng': '1.0.0', '@tesseract.js-data/kor': '1.0.0' };
export const receiptOcrFileSources = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/LICENSE.md', 'licenses/tesseract.js.LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'licenses/tesseract.js-core.LICENSE'],
  ...languages.flatMap(lang => [[`@tesseract.js-data/${lang}/package.json`, `licenses/${lang}.package.json`], [`@tesseract.js-data/${lang}/README.md`, `licenses/${lang}.README.md`]]),
  ...receiptOcrCoreNames.map(name => [`tesseract.js-core/${name}.wasm.js`, `core/${name}.wasm.js`]),
  ...languages.map(lang => [`@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`, `lang/${lang}.traineddata.gz`]),
];

export const receiptOcrDirectory = 'receipt-ocr';
export const receiptOcrManifestPath = `${receiptOcrDirectory}/build-manifest.json`;
export const receiptOcrAssetLimit = 16 * 1024 * 1024;
export const receiptOcrManifestLimit = 16 * 1024;
const requiredPaths = new Set(receiptOcrFileSources.map(([, path]) => path));

export function assetDigest(bytes) {
  return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function validAssetDigest(asset, maxSize) {
  return Number.isSafeInteger(asset?.size) && asset.size > 0 && asset.size <= maxSize &&
    typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256);
}

export function sameAsset(actual, expected) {
  return actual?.size === expected.size && actual.sha256 === expected.sha256;
}

export function readReceiptOcrManifest(bytes) {
  if (bytes.length > receiptOcrManifestLimit) throw new Error('Receipt OCR manifest exceeds its size limit.');
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files) || manifest.files.length !== requiredPaths.size ||
      !manifest.packages || Object.keys(manifest.packages).length !== Object.keys(receiptOcrPackages).length ||
      Object.entries(receiptOcrPackages).some(([name, version]) => manifest.packages[name] !== version)) {
    throw new Error('Receipt OCR manifest does not match the deployed engine.');
  }
  const seen = new Set();
  return manifest.files.map(entry => {
    if (!validAssetDigest(entry, receiptOcrAssetLimit) || !requiredPaths.has(entry.path) || seen.has(entry.path)) {
      throw new Error('Receipt OCR manifest contains an invalid asset.');
    }
    seen.add(entry.path);
    return { path: `${receiptOcrDirectory}/${entry.path}`, size: entry.size, sha256: entry.sha256 };
  });
}
