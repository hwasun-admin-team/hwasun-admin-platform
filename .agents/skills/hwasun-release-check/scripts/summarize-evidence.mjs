import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = x => typeof x === 'string' && /^[a-f0-9]{40}$/.test(x) && !/^0+$/.test(x);
const testState = state => ['passed','failed','cancelled','not_run'].includes(state) ? state : 'unverified';
const publishState = state => ['succeeded','failed','cancelled','building','pending','publishing'].includes(state) ? state : 'unverified';

export function summarizeEvidence(record = {}) {
  const {github = {}, sites = {}, sourceLink = {}, checks = {}, previous = {}} = record;
  const exactSiteVersion = Number.isSafeInteger(sites.version) && sites.version > 0 &&
    typeof sites.versionId === 'string' && sites.versionId.length > 0;
  const matchingPublishReceipt = exactSiteVersion &&
    typeof sites.deploymentId === 'string' && sites.deploymentId.length > 0 &&
    sites.publishedVersionId === sites.versionId;
  const bound = sha(github.sha) && sha(github.tree) && sha(sites.sha) &&
    sourceLink.githubSha === github.sha && sourceLink.sitesSha === sites.sha &&
    sourceLink.sourceTree === github.tree && ['verified_tree','validated_release_record'].includes(sourceLink.method);
  const conflict = sha(sourceLink.githubSha) && sha(sourceLink.sitesSha) && sha(sourceLink.sourceTree) &&
    sha(github.sha) && sha(github.tree) && sha(sites.sha) && !bound &&
    ['verified_tree','validated_release_record'].includes(sourceLink.method);
  const publication = matchingPublishReceipt ? publishState(sites.status) : 'unverified';
  const matchesGithub = sha(checks.testedSha) && checks.testedSha === github.sha;
  const matchesSavedSource = exactSiteVersion && sha(checks.testedSha) &&
    (checks.testedSha === sites.sha || (bound && matchesGithub));
  const verdict = confirmed => ({
    overall: confirmed ? testState(checks.overall) : 'unverified',
    focused: confirmed ? testState(checks.focused) : 'unverified',
  });
  const previousVerified = exactSiteVersion && Number.isSafeInteger(previous.version) && previous.version > 0 &&
    previous.version < sites.version && previous.siteId && previous.siteId === sites.siteId &&
    previous.status === 'succeeded' && typeof previous.versionId === 'string' && previous.versionId.length > 0 &&
    previous.publishedVersionId === previous.versionId;
  return {
    source: bound ? 'linked' : conflict ? 'conflict' : 'unverified',
    githubTests: verdict(matchesGithub),
    savedVersion: exactSiteVersion ? sites.version : null,
    savedSourceTests: verdict(matchesSavedSource),
    publishedVersion: publication === 'succeeded' ? sites.version : null,
    publishedSourceTests: verdict(publication === 'succeeded' && matchesSavedSource),
    publication,
    previousSuccessfulVersion: previousVerified ? previous.version : null,
    databaseRecovery: 'not_inferred',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error();
    process.stdout.write(JSON.stringify(summarizeEvidence(input), null, 2) + '\n');
  } catch {
    process.stderr.write('정해진 배포 근거 JSON을 입력해야 합니다. 입력 원문은 출력하지 않습니다.\n');
    process.exitCode = 2;
  }
}
