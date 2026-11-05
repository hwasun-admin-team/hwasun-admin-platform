import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSettings,staticFiles,packageSite } from '../scripts/sites-package.mjs';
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
 try {await writeFile(join(root,'index.html'),'test');await symlink(join(root,'index.html'),join(root,'link'));await assert.rejects(staticFiles(root),/disallowed/);await rm(join(root,'link'));await writeFile(join(root,'_worker.js'),'test');await assert.rejects(staticFiles(root),/disallowed/);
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
