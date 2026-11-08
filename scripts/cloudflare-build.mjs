import { fileURLToPath } from 'node:url';
import { readdir } from 'node:fs/promises';
import { isolatePreviewEnvironment, previewViteOptions } from './collaboration-config.mjs';
import { packageCloudflare } from './cloudflare-package.mjs';

isolatePreviewEnvironment();
const root = fileURLToPath(new URL('../', import.meta.url));
// The only public assets are generated from the pinned editor. No user uploads.
const publicEntries = await readdir(new URL('../public/', import.meta.url), { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
if (publicEntries.some(entry => entry.name !== 'document-editor' || !entry.isDirectory())) throw new Error('개인 자료가 섞이지 않도록 public에는 생성된 document-editor 폴더만 허용합니다.');
await import('./build-document-editor.mjs');
const { build } = await import('vite');
await build(previewViteOptions(root));
console.log(JSON.stringify(await packageCloudflare(root), null, 2));
console.log('보호 미리보기 빌드 완료. Cloudflare 계정 연결·Access 설정·실제 배포는 별도이며 아직 검증되지 않았습니다.');
