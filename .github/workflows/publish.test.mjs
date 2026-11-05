import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const workflow = readFileSync(new URL('./publish.yml', import.meta.url), 'utf8');
const checks = readFileSync(new URL('./collaboration.yml', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../../config/deployment.json', import.meta.url), 'utf8'));
const job = name => {
  const match = workflow.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z]+:|$(?![\\s\\S]))`, 'm'));
  assert.ok(match, `${name} job must exist`);
  return match[1];
};

test('only release pushes and explicit runs can publish, with a shared non-cancelling lock', () => {
  const trigger = workflow.slice(workflow.indexOf('on:'), workflow.indexOf('permissions:'));
  assert.match(trigger, /branches: \[release\/production\]/);
  assert.doesNotMatch(trigger, /pull_request|workflow_run/);
  assert.match(trigger, /options: \[check, setup, deploy, rollback\]/);
  assert.match(workflow, /group: hwasun-production-publisher\n  cancel-in-progress: false/);
  assert.match(workflow, /DEPLOYMENT_ENABLED === 'true'/);
  assert.match(job('preflight'), /No website was published/);
  assert.match(job('rollback'), /needs\.preflight\.outputs\.active == 'true'/);
});

test('production publishing requires preflight and the complete reusable regression suite', () => {
  assert.match(job('validate'), /needs: preflight/);
  assert.match(job('validate'), /uses: \.\/\.github\/workflows\/collaboration\.yml/);
  assert.doesNotMatch(job('validate'), /secrets: inherit/);
  assert.match(job('publish'), /needs: \[preflight, validate\]/);
  assert.match(checks, /workflow_call:/);
  for (const command of ['npm test', 'npm run test:team', 'npm run test:e2e', 'npm run test:auth-ui', 'npm run test:cloud-ui', 'npm run test:production-ui']) assert.ok(checks.includes(command), command);
  assert.ok(checks.includes('VITE_SUPABASE_PUBLISHABLE_KEY: ""'), 'regression suite must not receive production keys');
});

test('the selected source, actual build, stale guard, upload and verification stay ordered', () => {
  const publish = job('publish');
  assert.match(publish, /ref: \$\{\{ github\.sha \}\}/);
  const commands = ['npm run release:prepare', 'npm run release:latest', 'command: pages deploy', 'npm run release:verify'];
  const indices = commands.map(command => publish.indexOf(command));
  assert.ok(indices.every(index => index >= 0));
  assert.deepEqual([...indices].sort((a, b) => a - b), indices);
  assert.ok(publish.includes(`pages deploy ${config.staticDirectory} --project-name=`));
  assert.ok(publish.includes(`--branch=${config.branch} --commit-hash=`));
  assert.ok(publish.includes(`wranglerVersion: "${config.wranglerVersion}"`));
  assert.match(publish, /cloudflare\/wrangler-action@[a-f0-9]{40}/);
  assert.match(publish, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(job('rollback'), /npm run build|wrangler-action/);
});
