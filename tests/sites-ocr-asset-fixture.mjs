import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assetDigest, receiptOcrDirectory, receiptOcrFileSources, receiptOcrManifestPath, receiptOcrPackages } from '../scripts/receipt-ocr-assets.mjs';

export function receiptOcrFixture() {
  const bodies = new Map();
  const files = receiptOcrFileSources.map(([, path]) => {
    const body = Buffer.from(`synthetic ${path}`);
    bodies.set(`${receiptOcrDirectory}/${path}`, body);
    return { path, ...assetDigest(body) };
  });
  const manifest = Buffer.from(JSON.stringify({ schemaVersion: 1, packages: receiptOcrPackages, files }));
  bodies.set(receiptOcrManifestPath, manifest);
  return { bodies, receiptOcrManifest: assetDigest(manifest) };
}

export function writeReceiptOcrFixture(dist) {
  const fixture = receiptOcrFixture();
  for (const [path, bytes] of fixture.bodies) {
    const destination = join(dist, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  }
  return fixture;
}
