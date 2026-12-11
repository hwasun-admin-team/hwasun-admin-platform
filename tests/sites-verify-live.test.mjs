import assert from 'node:assert/strict';
import test from 'node:test';
import { HANDOFF_TARGET as target } from '../scripts/sites-handoff.mjs';
import { expectedRevision, verifyLive, SITE_ORIGIN } from '../scripts/sites-verify-live.mjs';

const githubSha = 'a'.repeat(40), sitesSha = 'b'.repeat(40), sourceTree = 'c'.repeat(40);
const expected = { githubSha, sitesSha, sourceTree };
const record = {
  schemaVersion: 1, kind: 'build_source_record', projectId: target.projectId,
  repository: target.repository, ...expected, entryScripts: ['/assets/index-current.js'],
};
const index = '<script type="module" src="/assets/index-current.js"></script>';

const privacy = '<title>개인정보 처리 안내 · 화순장애인평생교육원</title><script type="module" src="/assets/portal-entry-current.js"></script>';
function publicSite(metadata, html = url => url.pathname === '/privacy.html' ? privacy : index) {
  const requests = [];
  return { requests, async fetch(url, options) {
    assert.equal(url.origin, SITE_ORIGIN);
    if (url.pathname === '/release.json') assert.equal(url.search, '?release_check=123');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    requests.push(url.pathname + url.search);
    if (url.pathname === '/release.json') return Response.json(metadata);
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
  assert.deepEqual(published.requests, ['/release.json?release_check=123', '/', '/?view=account', '/?view=common-staff-duties', '/privacy.html']);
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
