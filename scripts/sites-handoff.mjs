// Read-only publication handoff builder. This never requests credentials or publishes a Site.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const HANDOFF_TARGET = Object.freeze({
  repository: 'hwasun-admin-team/hwasun-admin-platform',
  projectId: 'appgprj_6ae94f0251048191b9645ccf5f5eca2d',
  ref: 'refs/heads/release/production',
});
const shaPattern = /^[a-f0-9]{40}$/;
const idPattern = /^[1-9][0-9]{0,19}$/;
const actorPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,38})|[a-z0-9-]+\[bot\])$/i;
const fail = (reason) => { throw new Error('Publication handoff rejected: ' + reason); };

// This is a routing decision, not a permission grant. A Site error must not block
// independently authorized GitHub work. A publisher must verify its own native role.
export function contributionRoute({ githubAccess, sitesAccess }) {
  if (!['available', 'unavailable'].includes(githubAccess) ||
      !['owner', 'editor', 'viewer', 'unavailable', 'unknown'].includes(sitesAccess)) fail('access_state');
  return Object.freeze({
    source_work: githubAccess === 'available' ? 'continue_authorized_github_work' : 'blocked_github_access',
    preview: githubAccess === 'available' ? 'local_environment_preview' : 'unavailable',
    native_sites_annotations: ['owner', 'editor'].includes(sitesAccess) ? 'verify_in_own_account' : 'unavailable_in_this_connection',
    publication: ['owner', 'editor'].includes(sitesAccess) ? 'verify_native_access_and_release' : 'handoff_to_authorized_publisher',
    permission_granted: false,
  });
}

export function createReadiness(input) {
  if (input.repository !== HANDOFF_TARGET.repository || input.projectId !== HANDOFF_TARGET.projectId ||
      input.ref !== HANDOFF_TARGET.ref) fail('target');
  if (!shaPattern.test(input.githubSha ?? '') || !shaPattern.test(input.githubTree ?? '') ||
      input.githubSha === '0'.repeat(40) || input.githubTree === '0'.repeat(40)) fail('source_identity');
  if (!['push', 'workflow_dispatch'].includes(input.eventName)) fail('event');
  if (typeof input.actor !== 'string' || !actorPattern.test(input.actor)) fail('actor');
  if (typeof input.runId !== 'string' || !idPattern.test(input.runId) ||
      typeof input.runAttempt !== 'string' || !idPattern.test(input.runAttempt)) fail('run_identity');
  if (input.checksResult !== 'success') fail('checks_not_successful');
  return {
    schemaVersion: 2,
    repository: HANDOFF_TARGET.repository,
    project_id: HANDOFF_TARGET.projectId,
    github_sha: input.githubSha,
    github_tree: input.githubTree,
    source_ref: HANDOFF_TARGET.ref,
    state: 'awaiting_sites_publication',
    requested_by: { login: input.actor, source: 'github_actions_context', event: input.eventName },
    checks: {
      state: 'passed',
      scope: 'source_checks_only',
      workflow: 'site-release.yml',
      run_id: input.runId,
      run_attempt: input.runAttempt,
      url: 'https://github.com/' + HANDOFF_TARGET.repository + '/actions/runs/' + input.runId + '/attempts/' + input.runAttempt,
    },
    review: { state: 'not_verified', requirement: "Confirm the exact release and the user’s publication authorization before publishing." },
    publication: {
      state: 'not_started',
      automatic: false,
      native_site_access: 'not_verified',
      deployment_id: null,
      version_id: null,
    },
  };
}

export function recordReadiness({ cwd = process.cwd(), env = process.env, git = execFileSync } = {}) {
  if (env.GITHUB_ACTIONS !== 'true') fail('github_actions_context_required');
  const command = (args) => git('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const head = command(['rev-parse', '--verify', 'HEAD']);
  if (head !== env.GITHUB_SHA) fail('checkout_sha_mismatch');
  const tree = command(['rev-parse', '--verify', 'HEAD^{tree}']);
  if (command(['status', '--porcelain', '--untracked-files=no'])) fail('tracked_changes');
  const hosting = JSON.parse(readFileSync(resolve(cwd, '.openai/hosting.json'), 'utf8'));
  if (hosting.static?.directory !== 'dist') fail('hosting_directory');
  const record = createReadiness({
    repository: env.GITHUB_REPOSITORY, projectId: hosting.project_id, ref: env.GITHUB_REF,
    githubSha: head, githubTree: tree, actor: env.GITHUB_ACTOR, eventName: env.GITHUB_EVENT_NAME,
    runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, checksResult: env.VALIDATION_RESULT,
  });
  const directory = resolve(cwd, '.release');
  try {
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) fail('output_directory');
  } catch (error) { if (error.code !== 'ENOENT') throw error; mkdirSync(directory); }
  // A reused checkout must not silently overwrite an earlier handoff.
  writeFileSync(resolve(directory, 'sites-readiness.json'), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  return record;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === '--route') {
      if (args.length !== 5 || args[1] !== '--github-access' || args[3] !== '--sites-access') fail('route_arguments');
      console.log(JSON.stringify(contributionRoute({ githubAccess: args[2], sitesAccess: args[4] }), null, 2));
    } else {
      if (args.length) fail('arguments');
      recordReadiness();
      console.log('Source checks passed. No website was published. Publication handoff saved.');
    }
  }
  catch (error) {
    console.error(error.message?.startsWith('Publication handoff rejected:') ? error.message : 'Publication handoff rejected: local_context');
    process.exitCode = 1;
  }
}
