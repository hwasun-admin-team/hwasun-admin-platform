import { fileURLToPath } from 'node:url';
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
if (publicEntries.some(entry => !['document-editor', 'receipt-ocr'].includes(entry.name) || !entry.isDirectory())) throw new Error('개인 자료가 섞이지 않도록 public에는 생성된 document-editor·receipt-ocr 폴더만 허용합니다.');
await import('./build-document-editor.mjs');
await import('./build-receipt-ocr.mjs');
const { build } = await import('vite');
const options = previewViteOptions(root);
await build({ ...options, build: { ...options.build, outDir: output } });
console.log(JSON.stringify(await packageCloudflare(root, output), null, 2));
console.log(process.argv.includes('--check') ? '로컬 검사 산출물만 생성했습니다. Pages 배포 폴더 dist를 만들거나 갱신하지 않았습니다.' : '보호 미리보기 빌드 완료. 이 결과만으로 실제 배포 성공·접근 보호 검증을 주장하지 않습니다.');
