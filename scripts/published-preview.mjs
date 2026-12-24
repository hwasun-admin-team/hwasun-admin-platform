import {createServer} from 'node:http';
import {watchPublication,preferLive} from './auto-preview.mjs';

const types={
  js:'text/javascript', mjs:'text/javascript', css:'text/css', png:'image/png',
  webp:'image/webp', jpg:'image/jpeg', jpeg:'image/jpeg', svg:'image/svg+xml',
  woff:'font/woff',woff2:'font/woff2', ttf:'font/ttf',otf:'font/otf', wasm:'application/wasm',
  html:'text/html; charset=utf-8',gif:'image/gif',ico:'image/x-icon',txt:'text/plain',
};
function reply(res,type,data,code=200){
  res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'});
  res.end(data);
}
const json=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const route=url=>url.pathname==='/' || url.pathname==='/index.html';
const permitted=req=>['GET','HEAD'].includes(req.method);
function frame(address,url){
  // Never hand authentication links or arbitrary URL parameters to another origin.
  const link=new URL(address);
  for(const key of ['view','calendarDate','calendarMode','calendarRange','dutyWindow','permissionTab','tab']){
    const value=url.searchParams.get(key);
    if(value) link.searchParams.set(key,value);
  }
  link.searchParams.set('preview','live');
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>운영 화면 미리보기 · 행정망</title><style>body{margin:0}iframe{display:block;border:none;width:100%;height:100dvh}</style>'+
    '<iframe title="운영 화면 미리보기" referrerpolicy="no-referrer" src="'+link.href.replaceAll('&','&amp;')+'"></iframe></html>';
}

export function publishedPreview({port,inspect,disabled,fetchFile,now}) {
  const workspace='http://127.0.0.1:'+port;
  const instances=new Map();
  const watch=watchPublication({disabled,fetchFile,now,publish});
  let closed=false;

  async function status(res) {
    // Return the newly confirmed ID on this poll, even when the tab stayed
    // open. A slow connection must not leave the controls permanently busy.
    let timer;
    await Promise.race([watch.check(),new Promise(resolve=>{timer=setTimeout(resolve,6500);})]);
    clearTimeout(timer);
    const local=inspect();
    reply(res,'application/json',json({...local,...watch.status(),personal:!preferLive(local,null)}));
  }

  // Each build gets a new loopback origin. Browser storage, cookies from the
  // institution, credentials, local drafts and project files are not imported.
  // Keep old tabs functional for the lifetime of the development server.
  async function publish(pack,id){
    if(closed) throw Error('Closed');
    if(instances.has(id))return instances.get(id).address;
    const app=createServer((req,res)=>{
      if(!permitted(req)||req.headers.host!=='127.0.0.1:'+app.address()?.port)
        return reply(res,'text/plain','Forbidden',403);
      const url=new URL(req.url,workspace);
      const path=url.pathname.slice(1);
      if(path==='favicon.ico')return reply(res,'image/x-icon','',204);
      if(path==='__team/status.json') return void status(res);
      if(path==='__team/info.js') {
        const data={...inspect(),workspace,rendered:id.slice(0,10)};
        return reply(res,types.js,'window.__TEAM_PREVIEW__='+json(data));
      }
      if(route(url)){
        res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; connect-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; form-action 'self'; frame-ancestors "+workspace+' http://localhost:'+port);
        return reply(res,'text/html; charset=utf-8','<!doctype html><html lang="ko"><head><meta charset="utf-8">'+
          '<meta name="viewport" content="width=device-width,initial-scale=1"><title>공동개발 · 운영 화면</title>'+
          pack.styles.map(name=>'<link rel="stylesheet" href="/'+name+'">').join('')+
          '</head><body><div id="app"></div><script src="/__team/info.js"></script><script type="module" src="/'+pack.entry+'"></script></body></html>');
      }
      if(pack.files.has(path)) return reply(res,types[path.split('.').pop()],pack.files.get(path));
      // Only the matching local runtime resources may be read. No Vite
      // filesystem routes, project/environment files or arbitrary proxies.
      if(/^(?:pdfjs-assets|receipt-ocr|document-editor)\/[a-zA-Z0-9_./-]+$/.test(path)&&!path.includes('..')&&!path.includes('/.')){
        void fetch(workspace+'/'+path,{redirect:'error',signal:AbortSignal.timeout(15000)})
          .then(async r=>{
            if(!r.ok||!r.headers.get('content-type'))throw Error('missing resource');
            return reply(res,r.headers.get('content-type'),Buffer.from(await r.arrayBuffer()));
          }).catch(()=>reply(res,'text/plain','Unavailable',404));
        return;
      }
      return reply(res,'text/plain','Not found',404);
    });
    await new Promise((resolve,reject)=>app.once('error',reject).listen(0,'127.0.0.1',resolve));
    if(closed){app.close();throw Error('Closed');}
    const address='http://127.0.0.1:'+app.address().port;
    instances.set(id,{app,address});
    console.log('운영 화면 준비 완료 · '+id.slice(0,10)+' · 개인 작업 폴더 유지');
    return address;
  }

  return {
    name:'team-published-preview',
    configureServer(server) {
      const shutdown=()=>{
        closed=true;
        for(const {app} of instances.values()){app.close();app.closeAllConnections();}
        instances.clear();
      };
      server.httpServer?.once('close',shutdown);
      server.httpServer?.once('listening',()=>void watch.check());
      server.middlewares.use(async(req,res,next)=>{
        if(!permitted(req)||!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))return next();
        const url=new URL(req.url,workspace);
        if(url.pathname==='/favicon.ico') return reply(res,'image/x-icon','',204);
        if(url.pathname==='/__team/status.json') return status(res);
        if(disabled||url.searchParams.has('code')||url.searchParams.has('token_hash')||!route(url)||!req.headers.accept?.includes('text/html'))return next();
        const choice=url.searchParams.get('preview');
        if(!preferLive(inspect(),choice)) return next();
        // Recheck only on explicit page loads, never reload another active tab.
        const pending=watch.check(true);
        let timer;
        await Promise.race([pending,new Promise(resolve=>{ timer=setTimeout(resolve,watch.current()?9000:50000); })]);
        clearTimeout(timer);
        const active=watch.current();
        if(!active||!preferLive(inspect(),choice))return next();
        return reply(res,'text/html; charset=utf-8',frame(active.address,url));
      });
    },
  };
}
