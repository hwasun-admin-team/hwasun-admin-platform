import { fileURLToPath } from 'node:url';
import { isolatePreviewEnvironment, previewViteOptions } from './collaboration-config.mjs';

isolatePreviewEnvironment();
await import('./build-document-editor.mjs');
// A cold editor build sets NODE_ENV=production in this process. Its assets stay
// production-built; the following isolated localhost app must always use dev mode.
process.env.NODE_ENV = 'development';
const { createServer } = await import('vite');
const root = fileURLToPath(new URL('../', import.meta.url));
const server = await createServer(previewViteOptions(root));
await server.listen();
console.log('개인 AI 작업 미리보기 · DB 미연결 · 실제 개인정보를 입력하지 마세요.');
server.printUrls();
console.log('Codex 데스크톱의 Browser에서 위 주소를 열고 Annotate로 화면을 짚어 수정하세요.');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await server.close(); process.exit(0); });
