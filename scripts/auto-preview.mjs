import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const maxBytes=22*1024*1024;
const origin='https://hwasun-admin-review-20261103.parkjuha.chatgpt.site';
const assetName=/^assets\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(?:js|mjs|css|png|webp|jpe?g|svg|woff2?|ttf|wasm|gif|ico|txt|otf)$/;
export function preferLive(status,choice) {
  if(choice==='work') return false;
  if(choice==='live') return true;
  return status.branch==='develop' && !status.modified && !status.localAhead &&
    (status.state==='includes'||status.state==='behind');
}
export function decodePack(bytes,expected) {
  if(bytes.length>maxBytes || createHash('sha256').update(bytes).digest('hex')!==expected) throw Error('UI checksum');
  const pack=JSON.parse(gunzipSync(bytes,{maxOutputLength:72*1024*1024}).toString('utf8'));
  const files=new Map();
  if(!pack.files || Array.isArray(pack.files) || Object.keys(pack.files).length>1500) throw Error('UI files');
  for(const [name,value] of Object.entries(pack.files)){
    const guide=/^assets\/evidence-review-[a-zA-Z0-9_-]{8,32}\.html$/.test(name);
    if((!assetName.test(name)&&!guide) || name.includes('..') || typeof value!=='string') throw Error('UI asset '+name.slice(0,110));
    const data=Buffer.from(value,'base64');
    if (data.toString('base64')!==value) throw Error('UI data');
    files.set(name,data);
  }
  const {entry,styles}=pack;
  if(!files.has(entry) || !entry.endsWith('.js') || !Array.isArray(styles) ||
    !styles.every(name=>files.has(name)&&name.endsWith('.css'))) throw Error('UI entry');
  return {entry,styles,files};
}

async function retrieve(fetchFile,path,limit) {
  const response=await fetchFile(origin+path,{
    cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(limit>1000000?45000:8500),
    headers:{'cache-control':'no-cache'},
  });
  if(response.status!==200 || !response.body || Number(response.headers.get('content-length'))>limit) throw Error('UI unavailable');
  let size=0; const buffers=[];
  for await (const chunk of response.body){
    if((size+=chunk.length)>limit) throw Error('UI oversized');
    buffers.push(chunk);
  }
  return Buffer.concat(buffers,size);
}

// Only the published production document can announce an update. Saving a
// version, opening a PR or listening on a local port never selects a release.
export function watchPublication({fetchFile=fetch,publish,disabled=false,now=Date.now}) {
  let lastCheck=-Infinity, active, inflight, offline=true;
  async function readId(){
    const html=(await retrieve(fetchFile,'/',256*1024)).toString('utf8');
    const id=html.match(/<meta name="hwasun-local-ui" content="([a-f0-9]{64})">/)?.[1];
    if(!id) throw Error('No deployment marker');
    return id;
  }
  async function sync(){
    const id=await readId();
    if(id!==active?.id){
      const pack=decodePack(await retrieve(fetchFile,'/local-ui/'+id+'.bin',maxBytes),id);
      if(id!==await readId()) throw Error('Deployment changed');
      const address=await publish(pack,id);
      active={address,id};
    }
    offline=false;
  }
  return {
    check(navigation=false){
      if(disabled) return Promise.resolve();
      if(inflight) return inflight;
      if(now()-lastCheck<(navigation?2500:45000)) return Promise.resolve();
      lastCheck=now();
      return inflight=sync().catch(()=>{offline=true;}).finally(()=>{inflight=null;});
    },
    current(){return active;},
    status(){return {checking:!!inflight,offline,latest:active?.id.slice(0,10)??null};},
  };
}
