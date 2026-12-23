import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const origin = 'https://hwasun-admin-review-20261103.parkjuha.chatgpt.site';
const database = 'https://gbqmrsyjxdoyusfcjlna.supabase.co';
const port = 4196;
const preview = (await build({
  entryPoints: [fileURLToPath(new URL('../src/published-local-preview.ts', import.meta.url))],
  bundle: true, format: 'esm', write: false, loader: { '.md': 'text' },
})).outputFiles[0].contents;
const style = `
[data-local-hidden], [data-local-timetable-source] { display: none !important; }
[data-local-preview] .admin-tabs { flex-wrap: wrap; row-gap: 0; }
[data-local-preview] .local-preview-sections:not(:last-child) { margin-bottom: 4px; }
.local-preview-director-summary { display: grid; gap: 8px; min-width: 0; }
.local-instructor-planner { margin: 12px 0; padding: 12px; border: 1px solid var(--admin-line,#d7e2de); border-radius: 8px; background: white; }
.local-instructor-planner summary { cursor: pointer; font-weight: 700; }
.local-instructor-layout { display: grid; grid-template-columns: minmax(0,1.25fr) minmax(0,1fr); gap: 20px; }
.local-instructor-layout ul { max-height: 19rem; overflow: auto; padding: 0; list-style: none; }
.local-instructor-layout li button { text-align: left; width: 100%; padding: 8px; }
.local-instructor-layout li button[aria-pressed=true] { background: #dcf0e9; color: #07584b; }
.local-instructor-layout section:nth-child(2) label { display: grid; gap: 4px; margin-bottom: 8px; }
.local-instructor-layout :is(input[type=search],select) { width: 100%; }
.local-instructor-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.local-instructor-dialog { width: min(90vw, 1000px); padding: 12px; border: 1px solid #d7e2de; border-radius: 8px; }
.local-instructor-dialog header { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.local-instructor-dialog iframe { width: 100%; height: min(73vh, 760px); border: 1px solid #d7e2de; }
@media(max-width:760px) { .local-instructor-layout { grid-template-columns: 1fr; gap: 8px; } }
@media print { [data-local-preview], [data-local-timetable] .oe-heading, [data-local-timetable] .oe-filters, .local-instructor-planner { display: none !important; } }`;
const directoryStyle = `<style>
.admin-topbar,.admin-sidebar,.admin-mobile-nav,.admin-mobile-picker,.admin-breadcrumb,main>nav,.admin-card-footer,.admin-content>footer { display:none!important; }
.admin-app .workspace-shell { display:block!important; }
.admin-app .admin-page { padding:12px!important; }
</style>`;
const fetchAsset = path => fetch(new URL(path, origin), {
  redirect: 'error', signal: AbortSignal.timeout(20000),
});

const home = await fetchAsset('/');
if (!home.ok) throw new Error(`Published page returned HTTP ${home.status}`);
const html = (await home.text()).replace(
  /<script>\(function\(\)\{function c\(\)\{(?:(?!<\/script>)[\s\S])*?__CF\$cv\$params(?:(?!<\/script>)[\s\S])*?<\/script>/g, '',
).replace('</head>', '<link rel="stylesheet" href="/__local-preview.css"></head>')
  .replace('</body>', `<script type="module" src="/__local-preview.js?v=${Date.now()}"></script></body>`);
const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/[^" ]+\.js)"/)?.[1];
if (!entry) throw new Error('Published JavaScript entry was not found');

const pending = [entry];
const visited = new Set();
let key;
for (const path of pending) {
  if (visited.has(path)) continue;
  visited.add(path);
  const response = await fetchAsset(path);
  if (!response.ok) continue;
  const source = await response.text();
  if (source.includes(new URL(database).hostname)) {
    key = source.match(/sb_publishable_[\w-]+/)?.[0];
    if (!key) for (const [candidate] of source.matchAll(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g)) {
      try {
        const payload = JSON.parse(Buffer.from(candidate.split('.')[1], 'base64url'));
        if (payload.role === 'anon' && payload.ref === new URL(database).hostname.split('.')[0]) {
          key = candidate;
          break;
        }
      } catch { /* Skip values that are not client keys. */ }
    }
    if (key) break;
  }
  for (const [, filename] of source.matchAll(/["']\.\/([\w.-]+\.js)["']/g)) {
    if (pending.length < 100) pending.push(`/assets/${filename}`);
  }
}
if (!key) throw new Error('Published authentication configuration was not found');
const auth = await fetch(`${database}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(10000) });
if (!auth.ok) throw new Error(`Authentication endpoint returned HTTP ${auth.status}`);
await auth.body?.cancel();

createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) return response.writeHead(405).end();
    if (!['localhost', '127.0.0.1'].some(host => request.headers.host === `${host}:${port}`)) {
      return response.writeHead(403).end();
    }
    const { pathname, searchParams } = new URL(request.url, origin);
    if (pathname === '/__local-preview.js' || pathname === '/__local-preview.css') {
      const script = pathname.endsWith('.js');
      return response.writeHead(200, { 'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(request.method === 'HEAD' ? undefined : script ? preview : style);
    }
    if (pathname === '/') {
      return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(request.method === 'HEAD' ? undefined : searchParams.get('localDirectory') === '1' && searchParams.get('view') === 'people-instructors' ? html.replace('</head>', `${directoryStyle}</head>`) : html);
    }
    // Only retrieve published static assets. Browser authentication goes directly to Supabase.
    if (!/^\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|mjs|css|html|json|png|jpe?g|svg|ico|webp|woff2?|ttf|wasm|gz|pdf|gif|mp3|mp4|webmanifest)$/i.test(pathname)) {
      return response.writeHead(404).end();
    }
    const asset = await fetchAsset(pathname);
    const contentType = asset.headers.get('content-type');
    response.writeHead(asset.status, contentType ? { 'Content-Type': contentType } : {});
    if (request.method === 'HEAD' || !asset.body) {
      await asset.body?.cancel();
      return response.end();
    }
    const stream = Readable.fromWeb(asset.body);
    stream.on('error', () => response.destroy());
    response.on('close', () => stream.destroy());
    stream.pipe(response);
  } catch {
    if (!response.headersSent) response.writeHead(502);
    response.end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`http://localhost:${port}/ using published entry ${entry}; authentication HTTP ${auth.status}`);
});
