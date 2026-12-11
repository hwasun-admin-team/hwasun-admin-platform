// Read-only check of the publicly served release and its root module entry.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HANDOFF_TARGET as target } from './sites-handoff.mjs';
import { moduleEntryScripts } from './sites-package.mjs';

export const SITE_ORIGIN = 'https://hwasun-admin-review-20261103.parkjuha.chatgpt.site';
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && value !== '0'.repeat(40);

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
        !Array.isArray(record.entryScripts) || !record.entryScripts.length || record.entryScripts.length > 8) {
      return status('unverified', 'invalid_public_record');
    }
    const live = { githubSha: record.githubSha, sitesSha: record.sitesSha, sourceTree: record.sourceTree };
    if (Object.keys(expected).some(key => live[key] !== expected[key])) return status('not_live', 'source_differs', live);
    const paths = ['/', '/?view=account', '/?view=common-staff-duties'];
    const pages = await Promise.all(paths.map(path => fetchPage(new URL(path, SITE_ORIGIN), options)));
    if (pages.some(page => !page.ok)) return status('unverified', 'public_page_unavailable', live);
    const assets = await Promise.all(pages.map(async page => moduleEntryScripts(await page.text())));
    const mismatch = assets.findIndex(entries => entries.length !== record.entryScripts.length ||
      entries.some((path, i) => path !== record.entryScripts[i]));
    if (mismatch >= 0) return { ...status('not_live', 'entry_assets_differ', live), path: paths[mismatch] };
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
