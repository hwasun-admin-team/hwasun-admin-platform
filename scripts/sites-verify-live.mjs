// Read-only check of the publicly served release and its page module entries.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HANDOFF_TARGET as target } from './sites-handoff.mjs';
import { moduleEntryScripts } from './sites-package.mjs';

export const SITE_ORIGIN = 'https://hwasun-admin-review-20261103.parkjuha.chatgpt.site';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && value !== '0'.repeat(40);
const validEntries = entries => Array.isArray(entries) && entries.length > 0 && entries.length <= 8;
const sameEntries = (first, second) => first.length === second.length && first.every((path, i) => path === second[i]);
const privacyTitle = /<title>개인정보 처리 안내 · 화순장애인평생교육원<\/title>/;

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
    const appPaths = ['/', '/?view=account', '/?view=common-staff-duties'];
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
