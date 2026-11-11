import { lstat, readdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';

export const routes = { version: 1, include: ['/*'], exclude: [] };
export async function inspectAssets(directory) {
  const files = [];
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = resolve(path, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) {
        const name = relative(directory, full).replaceAll('\\', '/');
        const size = (await lstat(full)).size;
        if (size > 25 * 1024 * 1024) throw new Error(`Cloudflare 단일 파일 25 MiB 초과: ${name}`);
        if (/(^|\/)(\.env(?:\.|$)|\.git(?:\/|$)|credentials)|\.(?:key|pem|p12|map)$/i.test(name)) throw new Error(`배포에 포함할 수 없는 파일: ${name}`);
        files.push({ path: name, bytes: size });
      } else throw new Error('배포 폴더에는 일반 파일·폴더만 허용됩니다.');
    }
  }
  await visit(directory);
  if (files.length > 20_000) throw new Error('Cloudflare 무료 파일 수 20,000개 제한 초과');
  return files;
}

export async function packageCloudflare(root, output = resolve(root, 'dist')) {
  await copyFile(resolve(root, 'cloudflare/worker.mjs'), resolve(output, '_worker.js'));
  await writeFile(resolve(output, '_routes.json'), JSON.stringify(routes, null, 2) + '\n');
  const worker = await readFile(resolve(output, '_worker.js'), 'utf8');
  if (!worker.includes('verifyAccessToken') || !worker.includes('export default')) throw new Error('보호 Worker가 없습니다.');
  const files = await inspectAssets(output);
  return { files: files.length, largest: files.reduce((a, b) => a.bytes > b.bytes ? a : b), access: 'required', database: 'disabled' };
}
