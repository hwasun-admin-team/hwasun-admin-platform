import { publishedPreview } from './published-preview.mjs';
import { fileURLToPath } from 'node:url';
import { isolatePreviewEnvironment, previewViteOptions } from './collaboration-config.mjs';
import { previewPort, sourceChecker } from './collaboration-source.mjs';

isolatePreviewEnvironment();
const port = previewPort(process.argv.slice(2));
const checker = sourceChecker();
const disabled = process.env.COLLAB_OFFLINE === '1';
const status = checker.inspect(!disabled);
console.log('운영 UI 기준 '+status.baseline+'판 · '+status.message+' · '+status.branch+' @ '+status.hash+
  (status.modified?' · 개인 변경 포함':''));
console.log('운영 화면을 별도로 확인합니다. 개인 작업 파일은 변경하지 않습니다.');
await import('./build-document-editor.mjs');
// A cold editor build sets NODE_ENV=production. The preview must always stay in dev mode.
process.env.NODE_ENV = 'development';
const { createServer } = await import('vite');
const root = fileURLToPath(new URL('../', import.meta.url));
const options = previewViteOptions(root);
options.server = {...options.server, port, strictPort:true,
  open:process.env.HWASUN_PREVIEW_OPEN==='1' ? '/?view=common-staff-duties' : false};
options.define.__TEAM_PREVIEW__ = JSON.stringify(status);
const server = await createServer({...options,plugins:[
  publishedPreview({port, inspect:()=>checker.workspace(status),disabled}),
  {
  name:'team-local-entry',
  transformIndexHtml:{order:'pre', handler(html) {
    return html.replace('src="/src/entry.ts"', 'src="/scripts/collaboration-entry.ts"');
  }},
}]});
try {
  await server.listen();
  const address='http://127.0.0.1:'+port+'/?view=';
  console.log('공동개발 미리보기 · DB 미연결 · 실제 개인정보를 입력하지 마세요.');
  console.log('업무 캘린더  '+address+'common-staff-duties');
  console.log('오늘의 업무  '+address+'common-staff-duties&dutyWindow=today');
  console.log('공동개발 안내  '+address+'ai-development');
  server.printUrls();
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal, async()=>{await server.close();process.exit(0);});
} catch(error) {
  await server.close();
  if (!String(error.message).includes('already in use')) throw error;
  console.error(port+'번에서 기존 서버가 실행 중입니다. 해당 서버를 종료하거나 npm run dev:collab -- --port '+(port===65535?4173:port+1)+' 로 다른 주소를 선택하세요.');
  process.exitCode=1;
}
