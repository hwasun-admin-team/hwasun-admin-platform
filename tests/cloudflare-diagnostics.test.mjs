import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { previewBuildDiagnostics, protectionConfirmationState } from '../scripts/cloudflare-diagnostics.mjs';
import { previewBuildTarget } from '../scripts/collaboration-config.mjs';

test('보호 확인은 정확한 문자열 true만 허용하며 누락·빈 값·오류를 구분한다', () => {
  assert.equal(protectionConfirmationState(undefined), 'missing');
  assert.equal(protectionConfirmationState(''), 'empty');
  assert.equal(protectionConfirmationState('true'), 'confirmed');
  for (const value of [true, false, null, 1, 'TRUE', ' true', 'true ', '"true"', '1', 'yes']) {
    assert.equal(protectionConfirmationState(value), 'invalid');
    assert.throws(() => previewBuildTarget('/app', [], { CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: value }), /첫 배포 잠금/);
  }
});

test('진단 출력은 실제 빌드 입력을 분류하며 비밀값·임의 문자열을 노출하지 않는다', () => {
  const secret = 'not-for-logs@example.invalid/secret';
  const report = previewBuildDiagnostics({
    CF_PAGES: '1', PAGES_ENVIRONMENT: 'preview',
    CF_PAGES_BRANCH: `collab/${secret}`, CF_PAGES_COMMIT_SHA: 'a'.repeat(40),
    NODE_VERSION: secret, CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: secret,
    CLOUDFLARE_API_TOKEN: secret, VITE_PRIVATE_KEY: secret, ACCESS_TEAM_DOMAIN: secret,
  }, 'v22.23.4', '24.22.1');
  assert.deepEqual(report, {
    event: 'cloudflare-preview-preflight', node: '22.23.4', requiredNode: '24.22.1',
    nodeOverride: 'different', protectionConfirmation: 'invalid', pagesBuild: true,
    environment: 'preview', branch: 'collaboration', commit: 'a'.repeat(40),
  });
  assert.ok(!JSON.stringify(report).includes(secret));
  const missing = previewBuildDiagnostics({}, 'v24.22.1', '24.22.1');
  assert.equal(missing.nodeOverride, 'missing');
  assert.equal(missing.protectionConfirmation, 'missing');
  assert.equal(missing.branch, 'missing');
  const invalid = previewBuildDiagnostics({ CF_PAGES_BRANCH: secret, CF_PAGES_COMMIT_SHA: secret, PAGES_ENVIRONMENT: secret }, secret, secret);
  assert.equal(invalid.commit, 'unknown');
  assert.equal(invalid.environment, 'unknown');
  assert.equal(invalid.branch, 'other');
  assert.ok(!JSON.stringify(invalid).includes(secret));
});

test('진단 전용 명령은 확인값이 있어도 항상 실패 종료하고 산출물을 변경하지 않는다', async () => {
  const before = await stat('dist').catch(() => null);
  const beforeCheck = await stat('.cache/cloudflare-preview').catch(() => null);
  for (const confirmation of ['', 'true']) {
    const result = spawnSync(process.execPath, ['scripts/cloudflare-build.mjs', '--diagnose'], {
      encoding: 'utf8', env: { ...process.env, CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: confirmation },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout.trim());
    assert.equal(report.protectionConfirmation, confirmation ? 'confirmed' : 'empty');
    assert.match(result.stderr, /진단 전용 중단/);
    assert.deepEqual(await stat('dist').catch(() => null), before);
    assert.deepEqual(await stat('.cache/cloudflare-preview').catch(() => null), beforeCheck);
  }
});

test('Pages와 GitHub CI는 같은 저장소 Node 버전 파일을 사용하고 활성화 값은 커밋하지 않는다', async () => {
  const version = (await readFile('.node-version', 'utf8')).trim();
  assert.equal(version, '24.22.1');
  const workflow = await readFile('.github/workflows/collaboration.yml', 'utf8');
  assert.match(workflow, /node-version-file: "\.node-version"/);
  assert.ok(!workflow.includes('node-version: "24"'));
  const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  assert.ok(!JSON.stringify(config).includes('CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED'));
  const scripts = JSON.parse(await readFile('package.json', 'utf8')).scripts;
  assert.equal(scripts['cloudflare:diagnose'], 'node scripts/cloudflare-build.mjs --diagnose');
});
