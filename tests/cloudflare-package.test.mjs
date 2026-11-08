import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, open } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isolatePreviewEnvironment, previewViteOptions } from '../scripts/collaboration-config.mjs';
import { inspectAssets, packageCloudflare, routes } from '../scripts/cloudflare-package.mjs';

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
