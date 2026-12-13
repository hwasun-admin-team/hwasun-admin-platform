import assert from 'node:assert/strict';
import test from 'node:test';
import { HANDOFF_TARGET as target } from '../scripts/sites-handoff.mjs';
import { expectedRevision, verifyLive, SITE_ORIGIN } from '../scripts/sites-verify-live.mjs';
import { assetDigest, receiptOcrManifestPath } from '../scripts/receipt-ocr-assets.mjs';
import { receiptOcrFixture } from './sites-ocr-asset-fixture.mjs';

const githubSha = 'a'.repeat(40), sitesSha = 'b'.repeat(40), sourceTree = 'c'.repeat(40);
const expected = { githubSha, sitesSha, sourceTree };
const ocr = receiptOcrFixture();
const record = {
  schemaVersion: 1, kind: 'build_source_record', projectId: target.projectId,
  repository: target.repository, ...expected, entryScripts: ['/assets/index-current.js'], receiptOcrManifest: ocr.receiptOcrManifest,
};
const index = '<script type="module" src="/assets/index-current.js"></script>';

const privacy = '<title>개인정보 처리 안내 · 화순장애인평생교육원</title><script type="module" src="/assets/portal-entry-current.js"></script>';
function publicSite(metadata, html = url => url.pathname === '/privacy.html' ? privacy : index, assetResponse) {
  const requests = [];
  return { requests, async fetch(url, options) {
    assert.equal(url.origin, SITE_ORIGIN);
    if (url.pathname === '/release.json') assert.equal(url.search, '?release_check=123');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    requests.push(url.pathname + url.search);
    if (url.pathname === '/release.json') return Response.json(metadata);
    if (url.pathname.startsWith('/receipt-ocr/')) {
      assert.equal(url.search, '?release_check=123');
      const override = assetResponse?.(url.pathname);
      if (override) return override;
      const bytes = ocr.bodies.get(url.pathname.slice(1));
      assert.ok(bytes);
      const mime = url.pathname.endsWith('.json') ? 'application/json' : url.pathname.endsWith('.js') ? 'text/javascript' : 'application/gzip';
      return new Response(bytes, { headers: { 'Content-Type': mime } });
    }
    const page = typeof html === 'function' ? html(url) : html;
    return page instanceof Response ? page : new Response(page);
  } };
}

test('checks the fixed site against a ready source or a packaged revision', () => {
  const ready = { schemaVersion: 2, project_id: target.projectId, repository: target.repository,
    source_ref: target.ref, github_sha: githubSha, github_tree: sourceTree, checks: { state: 'passed' } };
  const prepared = { schemaVersion: 1, kind: 'sites_prepared_release',
    project_id: target.projectId, githubSha, sourceTree, commit_sha: sitesSha };
  assert.deepEqual(expectedRevision(ready), { githubSha, sourceTree });
  assert.deepEqual(expectedRevision(prepared), expected);
  assert.throws(() => expectedRevision({ ...ready, checks: { state: 'failed' } }));
  assert.throws(() => expectedRevision({ ...prepared, project_id: 'different-site' }));
});

test('requires the matching build record and page assets for a live result', async () => {
  const published = publicSite(record);
  assert.deepEqual(await verifyLive(expected, published.fetch, 123), {
    state: 'live_verified', url: SITE_ORIGIN, live: expected,
  });
  assert.deepEqual(published.requests.slice(0, 6), ['/release.json?release_check=123', '/', '/?view=account', '/?view=common-staff-duties', '/?view=operations-inventory&inventory=receive', '/privacy.html']);
  assert.deepEqual(new Set(published.requests.slice(6)), new Set([...ocr.bodies.keys()]
    .filter(path => /\.(?:js|gz)$/.test(path) || path === receiptOcrManifestPath).map(path => `/${path}?release_check=123`)));
});

test('a live release needs the recorded OCR manifest and the runtime responses to match it', async () => {
  const missing = publicSite({ ...record, receiptOcrManifest: undefined });
  assert.equal((await verifyLive(expected, missing.fetch, 123)).reason, 'receipt_ocr_manifest_unrecorded');

  const affected = '/receipt-ocr/worker.min.js';
  const failures = [
    [new Response('', { status: 404 }), 'receipt_ocr_asset_unavailable'],
    [new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }), 'receipt_ocr_asset_type_invalid'],
    [new Response('same MIME, wrong file', { headers: { 'Content-Type': 'text/javascript' } }), 'receipt_ocr_asset_differs'],
  ];
  for (const [response, reason] of failures) {
    const published = publicSite(record, undefined, path => path === affected ? response : undefined);
    assert.deepEqual(await verifyLive(expected, published.fetch, 123), { state: 'unverified', reason, expected, live: expected, path: affected });
  }
});

test('an OCR manifest cannot redirect verification to paths outside the required package', async () => {
  const manifest = JSON.parse(ocr.bodies.get(receiptOcrManifestPath));
  manifest.files[0].path = '../outside.js';
  const bytes = Buffer.from(JSON.stringify(manifest));
  const metadata = { ...record, receiptOcrManifest: { ...assetDigest(bytes), path: '/other.example/manifest.json' } };
  const published = publicSite(metadata, undefined, path => path === `/${receiptOcrManifestPath}`
    ? new Response(bytes, { headers: { 'Content-Type': 'application/json' } }) : undefined);
  assert.equal((await verifyLive(expected, published.fetch, 123)).reason, 'receipt_ocr_manifest_invalid');
  assert.ok(!published.requests.some(path => path.includes('outside') || path.includes('other.example')));
});

test('does not confuse a saved build with an older live release or page', async () => {
  const older = publicSite({ ...record, sitesSha: 'd'.repeat(40) });
  assert.equal((await verifyLive(expected, older.fetch, 123)).state, 'not_live');
  assert.deepEqual(older.requests, ['/release.json?release_check=123']);
  const mixed = publicSite(record, url => url.search === '?view=account' ? index.replace('current', 'old') : index);
  const mismatch = await verifyLive(expected, mixed.fetch, 123);
  assert.equal(mismatch.reason, 'entry_assets_differ');
  assert.equal(mismatch.path, '/?view=account');
});

test('requires the actual standalone privacy page and matches its module when recorded', async () => {
  const missing = publicSite(record, url => url.pathname === '/privacy.html' ? new Response('', { status: 404 }) : index);
  const unavailable = await verifyLive(expected, missing.fetch, 123);
  assert.equal(unavailable.state, 'unverified');
  assert.equal(unavailable.path, '/privacy.html');
  const fallback = publicSite(record, index);
  assert.equal((await verifyLive(expected, fallback.fetch, 123)).reason, 'privacy_page_differs');

  const withPrivacy = { ...record, privacyEntryScripts: ['/assets/portal-entry-current.js'] };
  assert.equal((await verifyLive(expected, publicSite(withPrivacy).fetch, 123)).state, 'live_verified');
  const old = publicSite(withPrivacy, url => url.pathname === '/privacy.html' ? privacy.replace('current', 'old') : index);
  assert.equal((await verifyLive(expected, old.fetch, 123)).reason, 'privacy_page_differs');
});

test('unavailable and malformed public metadata are reported without a success claim', async () => {
  const wrong = publicSite({ ...record, projectId: 'foreign-project' });
  assert.equal((await verifyLive(expected, wrong.fetch, 123)).state, 'unverified');
  const missing = async () => new Response('', { status: 404 });
  assert.equal((await verifyLive(expected, missing, 123)).reason, 'public_record_unavailable');
});

test('an otherwise valid OCR record cannot verify another site, commit or tree', async () => {
  for (const field of ['githubSha', 'sitesSha', 'sourceTree', 'projectId']) {
    const site = publicSite({ ...record, [field]: 'd'.repeat(40) });
    const result = await verifyLive(expected, site.fetch, 123);
    assert.equal(result.reason, field === 'projectId' ? 'invalid_public_record' : 'source_differs');
    assert.deepEqual(site.requests, ['/release.json?release_check=123']);
  }
});
