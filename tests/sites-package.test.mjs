import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,rm,symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSettings,staticFiles,packageSite,packageArguments,moduleEntryScripts } from '../scripts/sites-package.mjs';
import { writeReceiptOcrFixture } from './sites-ocr-asset-fixture.mjs';
const settings={VITE_SUPABASE_URL:'https://gbqmrsyjxdoyusfcjlna.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_FAKE_PUBLIC_EXAMPLE_ONLY'};
test('only the approved project public key is accepted, without echoing supplied values',()=>{
 assert.deepEqual(buildSettings(settings),settings);
 for(const invalid of [{...settings,VITE_SUPABASE_URL:'https://other.supabase.co'},{...settings,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_DO_NOT_ECHO'}]){
  assert.throws(()=>buildSettings(invalid),error=>!error.message.includes(invalid.VITE_SUPABASE_PUBLISHABLE_KEY));
 }
});
test('static hashes are stable and only regular browser files are accepted',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sites-assets-'));
 try {await mkdir(join(root,'assets'));await writeFile(join(root,'index.html'),'<main>test</main>');await writeFile(join(root,'assets/a.js'),'test');
 const first=await staticFiles(root);assert.deepEqual(await staticFiles(root),first);assert.equal(first.length,2);
 await writeFile(join(root,'.env'),'FAKE');await assert.rejects(staticFiles(root),/disallowed/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('a symlink or worker cannot enter the static deployment archive',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sites-assets-'));
 try {
  await writeFile(join(root,'index.html'),'test');
  await mkdir(join(root, 'original'));
  await symlink(join(root, 'original'), join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(staticFiles(root), /disallowed/);
  await rm(join(root, 'link'));
  await writeFile(join(root, '_worker.js'), 'test');
  await assert.rejects(staticFiles(root), /disallowed/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('packaging refuses dirty sources before building and suppresses build errors',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sites-package-'));let built=false;
 try {await mkdir(join(root,'.openai'));await writeFile(join(root,'.openai/hosting.json'),JSON.stringify({project_id:'appgprj_6ae94f0251048191b9645ccf5f5eca2d',static:{directory:'dist'}}));
 await assert.rejects(packageSite({root,archive:join(tmpdir(),'test-sites.tar.gz'),settings,run:()=>({status:0,stdout:' M dirty'})}),/Commit the exact source/);
 const run=(name,args)=>{if(name==='git')return{status:0,stdout:args[0]==='status'?'':'a'.repeat(40)};built=true;return{status:1,stderr:settings.VITE_SUPABASE_PUBLISHABLE_KEY};};
 await assert.rejects(packageSite({root,archive:join(tmpdir(),'test-sites.tar.gz'),settings,run}),error=>!error.message.includes(settings.VITE_SUPABASE_PUBLISHABLE_KEY));assert.ok(built);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('a blank-connection build is never accepted as a publishable archive',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sites-package-'));
 try {await mkdir(join(root,'.openai'));await mkdir(join(root,'dist'));await writeFile(join(root,'.openai/hosting.json'),JSON.stringify({project_id:'appgprj_6ae94f0251048191b9645ccf5f5eca2d',static:{directory:'dist'}}));await writeFile(join(root,'dist/index.html'),'missing connection');
 await assert.rejects(packageSite({root,archive:join(tmpdir(),'test-sites.tar.gz'),settings,build:false,run:(_name,args)=>({status:0,stdout:args[0]==='status'?'':'a'.repeat(40)})}),/do not include/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('a source change during the build cannot be attached to the earlier source SHA',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sites-package-race-'));let statusCalls=0;
 try {await mkdir(join(root,'.openai'));await mkdir(join(root,'dist'));await writeFile(join(root,'.openai/hosting.json'),JSON.stringify({project_id:'appgprj_6ae94f0251048191b9645ccf5f5eca2d',static:{directory:'dist'}}));await writeFile(join(root,'dist/index.html'),settings.VITE_SUPABASE_URL+' '+settings.VITE_SUPABASE_PUBLISHABLE_KEY);
 const run=(name,args)=>name==='git'?{status:0,stdout:args[0]==='status'?(statusCalls++?' M src/main.ts':''):'a'.repeat(40)}:{status:0,stdout:''};
 await assert.rejects(packageSite({root,archive:join(tmpdir(),'test-sites.tar.gz'),settings,run}),/Source changed/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('package arguments preserve the previous CLI and reject ambiguous or malformed provenance',()=>{
 assert.deepEqual(packageArguments(['--archive','/tmp/site.tar.gz']),{archive:'/tmp/site.tar.gz',githubSha:undefined});
 assert.deepEqual(packageArguments(['--github-sha','a'.repeat(40),'--archive','/tmp/site.tar.gz']),{archive:'/tmp/site.tar.gz',githubSha:'a'.repeat(40)});
 for (const args of [[],['--archive'],['--archive','/tmp/site.tar.gz','--archive','/tmp/other'],['--archive','/tmp/site.tar.gz','--github-sha','develop'],['--archive','/tmp/site.tar.gz','--token','DO_NOT_ECHO']]) assert.throws(()=>packageArguments(args),error=>!error.message.includes('DO_NOT_ECHO'));
});

test('module entry paths are local, normalized, unique, and do not include non-module scripts',()=>{
 assert.deepEqual(moduleEntryScripts('<script src="https://example.invalid/ignored.js"></script><script type="module" src="./assets/index-a.js"></script><script src="/assets/index-a.js" type=module></script><script type="module" src="assets/index-b.js"></script>'),['/assets/index-a.js','/assets/index-b.js']);
 assert.deepEqual(moduleEntryScripts('<script type="module">console.log("inline")</script>'),[]);
 assert.deepEqual(moduleEntryScripts('<script data-type="module" src="/assets/ignored.js"></script><script title="type=module" src="/assets/also-ignored.js"></script><script type="module" data-src="/assets/not-an-entry.js"></script>'),[]);
 assert.throws(()=>moduleEntryScripts('<script type="module" src="/assets/a.js" src="/assets/b.js"></script>'),/ambiguous/);
 for(const value of ['https://example.invalid/assets/a.js','//example.invalid/assets/a.js','/assets/../secret.js','/assets/a.js?token=DO_NOT_ECHO','data:text/javascript,code']) assert.throws(()=>moduleEntryScripts(`<script type="module" src="${value}"></script>`),error=>!error.message.includes(value));
});

test('entry records respect the public schema limit and reject ambiguous double-dot asset names',()=>{
 const scripts=Array.from({length:8},(_,i)=>`<script type="module" src="/assets/entry-${i}.js"></script>`).join('');
 assert.equal(moduleEntryScripts(scripts).length,8);
 assert.equal(moduleEntryScripts(scripts+'<script type="module" src="/assets/entry-0.js"></script>').length,8);
 assert.throws(()=>moduleEntryScripts(scripts+'<script type="module" src="/assets/entry-8.js"></script>'),/At most eight/);
 assert.throws(()=>moduleEntryScripts('<script type="module" src="/assets/index..abc.js"></script>'),/local static asset/);
});

const git = (root,args) => {
 const result=spawnSync('git',args,{cwd:root,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});
 assert.equal(result.status,0,result.stderr);
 return result.stdout.trim();
};
async function fixture() {
 const root=await mkdtemp(join(tmpdir(),'sites-provenance-')), archive=root+'.tar.gz';
 await mkdir(join(root,'.openai')); await mkdir(join(root,'dist/assets'),{recursive:true});
 await writeFile(join(root,'.gitignore'),'dist/\n');
 await writeFile(join(root,'.openai/hosting.json'),JSON.stringify({project_id:'appgprj_6ae94f0251048191b9645ccf5f5eca2d',static:{directory:'dist'}}));
 await writeFile(join(root,'index.html'),'<main>tracked source</main>');
 await writeFile(join(root,'dist/index.html'),'<script type="module" crossorigin src="/assets/index-fixture.js"></script>');
 await writeFile(join(root,'dist/assets/index-fixture.js'),settings.VITE_SUPABASE_URL+' '+settings.VITE_SUPABASE_PUBLISHABLE_KEY);
 const ocr = writeReceiptOcrFixture(join(root, 'dist'));
 git(root,['init','--quiet']); git(root,['add','.']); git(root,['commit','--quiet','-m','GitHub source fixture']);
 const githubSha=git(root,['rev-parse','HEAD']);
 git(root,['commit','--quiet','--allow-empty','-m','Native Sites mirror fixture']);
 return {root,archive,githubSha,ocr,sitesSha:git(root,['rev-parse','HEAD']),tree:git(root,['rev-parse','HEAD^{tree}']),cleanup:async()=>{await rm(root,{recursive:true,force:true});await rm(archive,{force:true});}};
}

test('a real Git/tar fixture records distinct commits only after verifying their shared tree',async()=>{
 const f=await fixture();
 try {
  const result=await packageSite({root:f.root,archive:f.archive,settings:{...settings,UNRELATED_SECRET:'NEVER_INCLUDE'},githubSha:f.githubSha,build:false});
  const metadata=JSON.parse(await readFile(join(f.root,'dist/release.json'),'utf8'));
  assert.notEqual(f.githubSha,f.sitesSha);assert.equal(result.commit_sha,f.sitesSha);assert.equal(result.file_count,3+f.ocr.bodies.size);
  assert.deepEqual({...metadata,builtAt:'<time>'},{schemaVersion:1,kind:'build_source_record',repository:'hwasun-admin-team/hwasun-admin-platform',projectId:'appgprj_6ae94f0251048191b9645ccf5f5eca2d',githubSha:f.githubSha,sitesSha:f.sitesSha,sourceTree:f.tree,builtAt:'<time>',entryScripts:['/assets/index-fixture.js'],receiptOcrManifest:f.ocr.receiptOcrManifest});
  assert.equal(new Date(metadata.builtAt).toISOString(),metadata.builtAt);
  assert.ok(!JSON.stringify(metadata).includes(settings.VITE_SUPABASE_PUBLISHABLE_KEY));assert.ok(!JSON.stringify(metadata).includes('NEVER_INCLUDE'));
  const tar=spawnSync('tar',['-xOzf',f.archive,'dist/release.json'],{encoding:'utf8'});assert.equal(tar.status,0);assert.deepEqual(JSON.parse(tar.stdout),metadata);
  assert.equal(git(f.root,['status','--porcelain=v1','--untracked-files=all']),'');
 }finally{await f.cleanup();}
});

test('packaging rejects a missing manifest and missing or changed OCR files even without a rebuild', async () => {
 const f = await fixture();
 try {
  const options = { root:f.root, archive:f.archive, settings, build:false };
  const manifest = join(f.root, 'dist/receipt-ocr/build-manifest.json');
  const worker = join(f.root, 'dist/receipt-ocr/worker.min.js');
  await rm(manifest);
  await assert.rejects(packageSite(options), /OCR build manifest is missing/);
  writeReceiptOcrFixture(join(f.root, 'dist'));
  await rm(worker);
  await assert.rejects(packageSite(options), /OCR asset is missing or changed: receipt-ocr\/worker\.min\.js/);
  await writeFile(worker, 'third-party HTML fallback');
  await assert.rejects(packageSite(options), /OCR asset is missing or changed: receipt-ocr\/worker\.min\.js/);
  await assert.rejects(readFile(f.archive), { code: 'ENOENT' });
 } finally { await f.cleanup(); }
});

test('packaging checks the OCR bytes inside the tar, not only the generated file list', async () => {
 const f = await fixture();
 try {
  const run = (name, args, options) => {
   const response = spawnSync(name, args, options);
   if (name === 'tar' && args[0] === '-xOf' && args.includes('dist/receipt-ocr/worker.min.js')) {
    response.stdout[response.stdout.length - 1] ^= 1;
   }
   return response;
  };
  await assert.rejects(packageSite({ root:f.root, archive:f.archive, settings, build:false, run }), /OCR archive asset changed/);
 } finally { await f.cleanup(); }
});

test('records the standalone privacy page entry and requires its bundled module', async () => {
 const f = await fixture();
 try {
  const privacy = join(f.root, 'dist/privacy.html');
  await writeFile(privacy, '<script type="module" src="/assets/portal-entry-fixture.js"></script>');
  const options = { root: f.root, archive: f.archive, settings, githubSha: f.githubSha, build: false };
  await assert.rejects(packageSite(options), /Privacy module entry script is missing/);
  await writeFile(join(f.root, 'dist/assets/portal-entry-fixture.js'), 'privacy entry');
  await packageSite(options);
  const metadata = JSON.parse(await readFile(join(f.root, 'dist/release.json'), 'utf8'));
  assert.deepEqual(metadata.entryScripts, ['/assets/index-fixture.js']);
  assert.deepEqual(metadata.privacyEntryScripts, ['/assets/portal-entry-fixture.js']);
 } finally { await f.cleanup(); }
});

test('different trees, non-commit objects, missing objects, and malformed IDs never produce a release record',async()=>{
 const f=await fixture();
 try {
  const options={root:f.root,archive:f.archive,settings,build:false};
  await assert.rejects(packageSite({...options,githubSha:'release/production'}),/full commit SHA/);
  await assert.rejects(packageSite({...options,githubSha:'f'.repeat(40)}),/GitHub source lookup failed/);
  await assert.rejects(packageSite({...options,githubSha:f.tree}),/must identify a commit/);
  await writeFile(join(f.root,'index.html'),'<main>new source</main>');git(f.root,['add','.']);git(f.root,['commit','--quiet','-m','Changed source tree']);
  await assert.rejects(packageSite({...options,githubSha:f.githubSha}),/trees do not match/);
  await assert.rejects(readFile(join(f.root,'dist/release.json')),{code:'ENOENT'});
  await assert.rejects(readFile(f.archive),{code:'ENOENT'});
 }finally{await f.cleanup();}
});

test('legacy packaging explicitly leaves the GitHub source unknown rather than inventing a match',async()=>{
 const f=await fixture();
 try {
  await packageSite({root:f.root,archive:f.archive,settings,build:false});
  const metadata=JSON.parse(await readFile(join(f.root,'dist/release.json'),'utf8'));
  assert.equal(metadata.githubSha,null);assert.equal(metadata.sitesSha,f.sitesSha);assert.equal(metadata.sourceTree,f.tree);
 }finally{await f.cleanup();}
});

test('connected packaging clears inherited preview inputs and rejects alternate-host routing files',async()=>{
 const f=await fixture();
 const previous=process.env.VITE_COLLABORATION_PREVIEW, extra=process.env.VITE_UNEXPECTED;
 try {
  process.env.VITE_COLLABORATION_PREVIEW='true'; process.env.VITE_UNEXPECTED='not-for-the-client';
  let builds=0;
  const run=(name,args,options)=>{
   if(name==='npm' || name===process.execPath){
    builds++;
    assert.deepEqual(args.slice(-3), ['run', 'build', '--ignore-scripts=false']);
    assert.equal(options.env.VITE_COLLABORATION_PREVIEW,'false');
    assert.equal(options.env.VITE_UNEXPECTED,undefined);
    assert.equal(options.env.VITE_DATA_MODE,'supabase');
    assert.equal(options.env.VITE_SUPABASE_URL,settings.VITE_SUPABASE_URL);
    return {status:0,stdout:''};
   }
   return spawnSync(name,args,options);
  };
  await packageSite({root:f.root,archive:f.archive,settings,githubSha:f.githubSha,run});
  assert.equal(builds,1);
  await writeFile(join(f.root,'dist/_routes.json'),'{}');
  await assert.rejects(staticFiles(join(f.root,'dist')),/disallowed/);
 }finally{
  if(previous===undefined)delete process.env.VITE_COLLABORATION_PREVIEW;else process.env.VITE_COLLABORATION_PREVIEW=previous;
  if(extra===undefined)delete process.env.VITE_UNEXPECTED;else process.env.VITE_UNEXPECTED=extra;
  await f.cleanup();
 }
});
