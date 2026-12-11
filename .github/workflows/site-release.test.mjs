import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const workflow = readFileSync(new URL('./site-release.yml', import.meta.url), 'utf8');
const builder = readFileSync(new URL('../../scripts/sites-handoff.mjs', import.meta.url), 'utf8');
test('release checks use the same source-aware validation workflow without deployment credentials', () => {
  assert.match(workflow, /branches: \[release\/production\]/);
  assert.match(workflow, /uses: \.\/\.github\/workflows\/collaboration\.yml/);
  assert.match(workflow, /actions: read/);
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_|wrangler|secrets: inherit|pull_request_target|contents: write/);
});
test('validated release produces only a pending handoff with exact Site identity', () => {
  assert.match(workflow, /needs: validate/);
  assert.match(workflow, /VALIDATION_RESULT: \$\{\{ needs\.validate\.result \}\}/);
  assert.match(workflow, /run: node scripts\/sites-handoff\.mjs/);
  assert.match(workflow, /This workflow does not publish/);
  assert.match(workflow, /sites-verify-live\.mjs .*--snapshot/);
  assert.match(workflow, /path: \.release\/sites-readiness\.json/);
  assert.match(builder, /state: 'awaiting_sites_publication'/);
  assert.match(builder, /appgprj_6ae94f0251048191b9645ccf5f5eca2d/);
});
