import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, open } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isolatePreviewEnvironment, previewViteOptions, previewBuildTarget } from '../scripts/collaboration-config.mjs';
import { inspectAssets, packageCloudflare, routes } from '../scripts/cloudflare-package.mjs';
import { accessConfiguration, handleRequest } from '../cloudflare/worker.mjs';

test('확정한 Pages 프로젝트명·기본/preview 호스트를 설정과 문서에 일치시킨다', async () => {
  const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  const guide = await readFile('docs/collaboration/CLOUDFLARE-PREVIEW.md', 'utf8');
  assert.equal(config.name, 'hwasun-admin-platform');
  assert.equal(config.pages_build_output_dir, './dist');
  assert.ok(guide.includes(`확정 프로젝트명: \`${config.name}\``));
  assert.ok(guide.includes(`\`${config.name}.pages.dev\``));
  assert.ok(guide.includes(`\`*.${config.name}.pages.dev\``));
  assert.ok(!guide.includes('hwasun-admin-collaboration'));
  assert.ok(!guide.includes('<project>.pages.dev'));
});

test('확인한 단일 Access 앱을 두 환경에 적용하되 미인증 자산·배포는 계속 차단한다', async () => {
  const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  const guide = await readFile('docs/collaboration/CLOUDFLARE-PREVIEW.md', 'utf8');
  const expected = {
    ACCESS_TEAM_DOMAIN: 'hwasun-admin-platform-pages.cloudflareaccess.com',
    ACCESS_AUD: 'caaf66db263b42e56f5f1a78b4232215481cadc58e7ba63a408a5f2ef08d6d22',
  };
  for (const env of [config.vars, config.env.preview.vars]) {
    assert.deepEqual(env, expected);
    assert.deepEqual(accessConfiguration(env), { issuer: `https://${expected.ACCESS_TEAM_DOMAIN}`, audience: expected.ACCESS_AUD });
    const response = await handleRequest(new Request('https://preview.test/assets/app.js'), { ...env, ASSETS: { fetch() { assert.fail('An unauthenticated request must never reach assets'); } } });
    assert.equal(response.status, 401);
    assert.throws(() => previewBuildTarget('/app', [], env), /첫 배포 잠금/);
  }
  assert.ok(guide.includes('동일 Access 앱'));
  assert.ok(guide.includes(expected.ACCESS_TEAM_DOMAIN));
  assert.ok(guide.includes(expected.ACCESS_AUD));
  assert.ok(!guide.includes('앱 두 개가 모두 존재'));
  assert.ok(!JSON.stringify(config).includes('CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED'));
});

test('보호 설정 확인 전 첫 배포는 빌드 단계에서 잠그고 로컬 검사 산출물을 분리한다', () => {
  for (const env of [{}, { CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: 'false' }, { CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: 'yes' }]) assert.throws(() => previewBuildTarget('/app/', [], env), /첫 배포 잠금/);
  assert.equal(previewBuildTarget('/app/', ['--check'], {}), '/app/.cache/cloudflare-preview');
  assert.equal(previewBuildTarget('/app/', [], { CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED: 'true' }), '/app/dist');
  assert.throws(() => previewBuildTarget('/app', ['--unknown'], {}), /지원하지 않는/);
});

test('계정 설정과 무관하게 Vite 공개 변수·DB 설정을 제거하고 localhost만 사용', () => {
  const env = { VITE_PRIVATE_SECRET: 'must-not-leak', VITE_SUPABASE_URL: 'https://real.invalid', VITE_SUPABASE_PUBLISHABLE_KEY: 'real', OTHER: 'keep' };
  isolatePreviewEnvironment(env);
  assert.deepEqual(env, { VITE_DATA_MODE: 'demo', VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', VITE_COLLABORATION_PREVIEW: 'true', OTHER: 'keep' });
  const config = previewViteOptions('/test');
  assert.equal(config.envDir, false);
  assert.equal(config.server.host, '127.0.0.1');
  assert.equal(config.build.sourcemap, false);
});

test('출력에 보호 Worker와 예외 없는 전체 경로 적용', async () => {
  const output = await mkdtemp(join(tmpdir(), 'hwasun-package-'));
  try {
    await writeFile(join(output, 'index.html'), '<html>test only</html>');
    const result = await packageCloudflare(process.cwd(), output);
    assert.equal(result.database, 'disabled');
    assert.equal(result.access, 'required');
    assert.deepEqual(JSON.parse(await readFile(join(output, '_routes.json'), 'utf8')), { version: 1, include: ['/*'], exclude: [] });
    assert.deepEqual(routes.exclude, []);
    assert.equal(await readFile(join(output, '_worker.js'), 'utf8'), await readFile('cloudflare/worker.mjs', 'utf8'));
  } finally { await rm(output, { recursive: true, force: true }); }
});

test('25 MiB 초과·비밀 파일·심볼릭 링크를 배포하지 않는다', async () => {
  const output = await mkdtemp(join(tmpdir(), 'hwasun-package-'));
  try {
    for (const path of ['.env.local', 'private.key', 'bundle.js.map']) {
      await writeFile(join(output, path), 'test');
      await assert.rejects(inspectAssets(output), /포함할 수 없는/);
      await rm(join(output, path));
    }
    const file = await open(join(output, 'large.wasm'), 'w');
    await file.truncate(25 * 1024 * 1024 + 1); await file.close();
    await assert.rejects(inspectAssets(output), /25 MiB/);
    await rm(join(output, 'large.wasm'));
    await mkdir(join(output, 'folder'));
    await symlink(join(output, 'folder'), join(output, 'link'));
    await assert.rejects(inspectAssets(output), /일반 파일/);
  } finally { await rm(output, { recursive: true, force: true }); }
});
