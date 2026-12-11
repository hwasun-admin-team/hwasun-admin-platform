// Read-only check of the publicly served release, page modules, and OCR runtime.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HANDOFF_TARGET as target } from './sites-handoff.mjs';
import { moduleEntryScripts } from './sites-package.mjs';
import { assetDigest, readReceiptOcrManifest, receiptOcrManifestLimit, receiptOcrManifestPath, sameAsset, validAssetDigest } from './receipt-ocr-assets.mjs';

export const SITE_ORIGIN = 'https://hwasun-admin-review-20261103.parkjuha.chatgpt.site';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && value !== '0'.repeat(40);
const validEntries = entries => Array.isArray(entries) && entries.length > 0 && entries.length <= 8;
const sameEntries = (first, second) => first.length === second.length && first.every((path, i) => path === second[i]);
const privacyTitle = /<title>개인정보 처리 안내 · 화순장애인평생교육원<\/title>/;

async function readSizedBody(response, size) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const bytes = Buffer.alloc(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return offset === size ? bytes : null;
      if (offset + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
}

async function checkReceiptOcrAsset(asset, fetchRevision) {
  const path = `/${asset.path}`;
  let response;
  try { response = await fetchRevision(path); }
  catch { return { reason: 'receipt_ocr_asset_unavailable', path }; }
  if (!response.ok) { await response.body?.cancel(); return { reason: 'receipt_ocr_asset_unavailable', path }; }
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const acceptedMime = path.endsWith('.json') ? ['application/json'] : path.endsWith('.js')
    ? ['text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript']
    : ['application/gzip', 'application/x-gzip', 'application/octet-stream'];
  if (!acceptedMime.includes(mime)) {
    await response.body?.cancel();
    return { reason: 'receipt_ocr_asset_type_invalid', path };
  }
  let bytes;
  try { bytes = await readSizedBody(response, asset.size); }
  catch { return { reason: 'receipt_ocr_asset_unavailable', path }; }
  if (!bytes || !sameAsset(assetDigest(bytes), asset)) return { reason: 'receipt_ocr_asset_differs', path };
  return { bytes };
}

export function expectedRevision(record) {
  if (record?.project_id === target.projectId) {
    if (record.schemaVersion === 2 && record.repository === target.repository && record.source_ref === target.ref &&
        record.checks?.state === 'passed' && sha(record.github_sha) && sha(record.github_tree)) {
      return { githubSha: record.github_sha, sourceTree: record.github_tree };
    }
    if (record.schemaVersion === 1 && record.kind === 'sites_prepared_release' &&
        sha(record.githubSha) && sha(record.sourceTree) && sha(record.commit_sha)) {
      return { githubSha: record.githubSha, sourceTree: record.sourceTree, sitesSha: record.commit_sha };
    }
  }
  throw new Error('Use a verified Sites readiness or preparation record for this project.');
}

export async function verifyLive(expected, fetchPage = fetch, stamp = Date.now()) {
  const revisionUrl = path => {
    const url = new URL(path, SITE_ORIGIN);
    url.searchParams.set('release_check', String(stamp));
    return url;
  };
  const options = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) };
  const status = (state, reason, live) => ({ state, reason, expected, ...(live ? { live } : {}) });
  try {
    const metadata = await fetchPage(revisionUrl('/release.json'), options);
    if (!metadata.ok) return status('unverified', 'public_record_unavailable');
    const record = await metadata.json();
    if (record?.schemaVersion !== 1 || record.kind !== 'build_source_record' || record.projectId !== target.projectId ||
        record.repository !== target.repository || ![record.githubSha, record.sitesSha, record.sourceTree].every(sha) ||
        !validEntries(record.entryScripts) || (record.privacyEntryScripts !== undefined && !validEntries(record.privacyEntryScripts))) {
      return status('unverified', 'invalid_public_record');
    }
    const live = { githubSha: record.githubSha, sitesSha: record.sitesSha, sourceTree: record.sourceTree };
    if (Object.keys(expected).some(key => live[key] !== expected[key])) return status('not_live', 'source_differs', live);
    const appPaths = ['/', '/?view=account', '/?view=common-staff-duties', '/?view=operations-inventory&inventory=receive'];
    const privacyPath = '/privacy.html';
    const paths = [...appPaths, privacyPath];
    const pages = await Promise.all(paths.map(path => fetchPage(new URL(path, SITE_ORIGIN), options)));
    const unavailable = pages.findIndex(page => !page.ok);
    if (unavailable >= 0) return { ...status('unverified', 'public_page_unavailable', live), path: paths[unavailable] };
    const html = await Promise.all(pages.map(page => page.text()));
    const appAssets = html.slice(0, appPaths.length).map(moduleEntryScripts);
    const mismatch = appAssets.findIndex(entries => !sameEntries(entries, record.entryScripts));
    if (mismatch >= 0) return { ...status('not_live', 'entry_assets_differ', live), path: appPaths[mismatch] };
    const privacyHtml = html.at(-1);
    const privacyAssets = moduleEntryScripts(privacyHtml);
    // Archives prepared by #419 do not record the standalone page's own asset name.
    if (!privacyTitle.test(privacyHtml) || !privacyAssets.length || sameEntries(privacyAssets, record.entryScripts) ||
        (record.privacyEntryScripts && !sameEntries(privacyAssets, record.privacyEntryScripts))) {
      return { ...status('not_live', 'privacy_page_differs', live), path: privacyPath };
    }
    if (!validAssetDigest(record.receiptOcrManifest, receiptOcrManifestLimit)) return status('unverified', 'receipt_ocr_manifest_unrecorded', live);
    const fetchRevision = path => fetchPage(revisionUrl(path), { ...options, signal: AbortSignal.timeout(12000) });
    const { size, sha256 } = record.receiptOcrManifest;
    const manifest = await checkReceiptOcrAsset({ path: receiptOcrManifestPath, size, sha256 }, fetchRevision);
    if (manifest.reason) return { ...status('unverified', manifest.reason, live), path: manifest.path };
    let assets;
    try { assets = readReceiptOcrManifest(manifest.bytes); }
    catch { return status('unverified', 'receipt_ocr_manifest_invalid', live); }
    const checked = await Promise.all(assets.filter(asset => /\.(?:js|gz)$/.test(asset.path)).map(asset => checkReceiptOcrAsset(asset, fetchRevision)));
    const failure = checked.find(asset => asset.reason);
    if (failure) return { ...status('unverified', failure.reason, live), path: failure.path };
    return { state: 'live_verified', url: SITE_ORIGIN, live };
  } catch {
    return status('unverified', 'public_response_unavailable_or_invalid');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [flag, record, mode, ...rest] = process.argv.slice(2);
    if (flag !== '--record' || !record || (mode !== undefined && mode !== '--snapshot') || rest.length) {
      throw new Error('Expected release record path.');
    }
    const result = await verifyLive(expectedRevision(JSON.parse(await readFile(record, 'utf8'))));
    console.log(JSON.stringify(result));
    if (result.state !== 'live_verified' && mode !== '--snapshot') process.exitCode = 1;
  } catch {
    console.error('Use --record <Sites readiness or preparation JSON> [--snapshot].');
    process.exitCode = 1;
  }
}
