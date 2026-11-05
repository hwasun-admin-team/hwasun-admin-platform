import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const workflow=readFileSync(new URL('./site-release.yml',import.meta.url),'utf8');
test('release checks use the same source and full regression workflow without deployment credentials',()=>{
 assert.match(workflow,/branches: \[release\/production\]/);assert.match(workflow,/uses: \.\/\.github\/workflows\/collaboration\.yml/);assert.match(workflow,/ref: \$\{\{ github\.sha \}\}/);
 assert.doesNotMatch(workflow,/CLOUDFLARE_|wrangler|secrets: inherit|pull_request_target/);
});
test('readiness is explicitly publication pending and preserves the current Site identity',()=>{
 assert.match(workflow,/state: 'awaiting_sites_publication'/);assert.match(workflow,/No website was published/);assert.match(workflow,/appgprj_6ae94f0251048191b9645ccf5f5eca2d/);
});
