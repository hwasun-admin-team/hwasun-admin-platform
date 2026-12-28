import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { isolatePreviewEnvironment, previewViteOptions, previewBuildTarget } from './collaboration-config.mjs';
import { packageCloudflare } from './cloudflare-package.mjs';
import { previewBuildDiagnostics } from './cloudflare-diagnostics.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const requiredNode = (await readFile(new URL('../.node-version', import.meta.url), 'utf8')).trim();
console.log(JSON.stringify(previewBuildDiagnostics(process.env, process.version, requiredNode)));
if (process.argv.length === 3 && process.argv[2] === '--diagnose') {
  // Always fail the Pages build, even when the attestation is present. Do not
  // generate or touch assets, and never upload an old dist as a diagnostic run.
  console.error('진단 전용 중단: 환경 상태만 출력했습니다. 자산을 생성하지 않았으며 배포하지 않도록 exit 1로 종료합니다.');
  process.exit(1);
}
isolatePreviewEnvironment();
const output = previewBuildTarget(root, process.argv.slice(2), process.env);
// Public assets are generated from the pinned editor and local receipt OCR.
// User uploads are never stored here.
const publicEntries = await readdir(new URL('../public/', import.meta.url), { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
// Only these two reviewed static files may sit alongside the generated assets.
// Accept either Git checkout line ending, never a replacement file or symlink.
const reviewed = new Map([
  ['Jua-OFL.txt', '37c7903f9c06b3c7935ea3f28f1dbf01f2fe45696da6b7eef5942ec61f4c1c09'],
  ['mobile.html', 'bf20a7aee3532f48b31d0d7a301c36879acba69ea5fd204bde0bff6277bbd8a7'],
]);
for (const entry of publicEntries) {
  if (entry.isDirectory() && ['document-editor', 'receipt-ocr'].includes(entry.name)) continue;
  if (entry.isFile() && reviewed.has(entry.name)) {
    const content = await readFile(new URL('../public/' + entry.name, import.meta.url), 'utf8');
    const digest = createHash('sha256').update(content.replaceAll('\r\n', '\n')).digest('hex');
    if (digest === reviewed.get(entry.name)) continue;
  }
  throw new Error('개인 자료가 섞이지 않도록 public에는 검증된 정적 파일과 생성된 document-editor·receipt-ocr 폴더만 허용합니다.');
}
await import('./build-document-editor.mjs');
await import('./build-receipt-ocr.mjs');
const { build } = await import('vite');
const options = previewViteOptions(root);
await build({ ...options, build: { ...options.build, outDir: output } });
console.log(JSON.stringify(await packageCloudflare(root, output), null, 2));
console.log(process.argv.includes('--check') ? '로컬 검사 산출물만 생성했습니다. Pages 배포 폴더 dist를 만들거나 갱신하지 않았습니다.' : '보호 미리보기 빌드 완료. 이 결과만으로 실제 배포 성공·접근 보호 검증을 주장하지 않습니다.');
