// Packages the static archive accepted by the native Sites save_site_version contract.
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, readdir, lstat, mkdir } from 'node:fs/promises';
import { resolve, relative, join, dirname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { SITE_TARGET } from './sites-source.mjs';

const PROJECT_REF = 'gbqmrsyjxdoyusfcjlna';
const SHA = /^[a-f0-9]{40}$/;
const hash = data => createHash('sha256').update(data).digest('hex');
export class SitePackageError extends Error {}
const stop = message => { throw new SitePackageError(message); };

export function buildSettings(input) {
  const url = input?.VITE_SUPABASE_URL, key = input?.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (url !== `https://${PROJECT_REF}.supabase.co` || typeof key !== 'string') stop('Approved public database settings are required.');
  let valid = /^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key);
  if (!valid && key.split('.').length === 3) {
    try { const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); valid = payload.role === 'anon' && payload.ref === PROJECT_REF; } catch {}
  }
  if (!valid) stop('Use the approved project’s public client key; secret/service_role keys are forbidden.');
  return { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key };
}

export async function staticFiles(root) {
  const files = [];
  if ((await lstat(root)).isSymbolicLink()) stop('Static output cannot be a symlink.');
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name), name = relative(root, path).split('\\').join('/');
      if (entry.isSymbolicLink() || /(^|\/)(\.git|\.env(?:\..*)?|_worker\.js|_routes\.json|functions)$/.test(name) || /\.(pem|key|p12)$/i.test(name)) stop('Static output contains a disallowed file.');
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) { const bytes = await readFile(path); files.push({ path: name, size: bytes.length, sha256: hash(bytes) }); }
      else stop('Only regular static files can be packaged.');
    }
  }
  await walk(root);
  files.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!files.some(file => file.path === 'index.html')) stop('Static index.html is missing.');
  return files;
}

export function packageArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!['--archive', '--github-sha'].includes(flag) || !value || values[flag] !== undefined) stop('Use --archive with an absolute output path and optional --github-sha with a full commit SHA.');
    values[flag] = value;
  }
  if (!values['--archive'] || (values['--github-sha'] !== undefined && !SHA.test(values['--github-sha']))) stop('Use --archive with an absolute output path and optional --github-sha with a full commit SHA.');
  return { archive: values['--archive'], githubSha: values['--github-sha'] };
}

export function moduleEntryScripts(html) {
  const entries = new Set();
  for (const script of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attributes = new Map();
    for (const attribute of script[1].matchAll(/(?:^|\s)([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const name = attribute[1].toLowerCase();
      if (attributes.has(name) && ['type','src'].includes(name)) stop('Module entry script has ambiguous attributes.');
      attributes.set(name, attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
    }
    if (attributes.get('type')?.toLowerCase() !== 'module' || !attributes.has('src')) continue;
    const value = attributes.get('src');
    if (!/^(?:\/|\.\/)?assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/.test(value) || value.includes('..')) stop('Module entry script must be a local static asset.');
    entries.add('/' + value.replace(/^(?:\/|\.\/)/, ''));
    if (entries.size > 8) stop('At most eight module entry scripts can be recorded.');
  }
  return [...entries].sort();
}

export async function packageSite({ archive, settings, githubSha, root = process.cwd(), run = spawnSync, build = true }) {
  const values = buildSettings(settings);
  if (githubSha !== undefined && (typeof githubSha !== 'string' || !SHA.test(githubSha))) stop('GitHub source must be a full commit SHA.');
  if (!isAbsolute(archive) || relative(root, archive).split(/[\\/]/)[0] !== '..') stop('Archive must be an absolute path outside the source checkout.');
  const hostingPath = join(root, '.openai/hosting.json');
  if ((await lstat(join(root, '.openai'))).isSymbolicLink() || !(await lstat(hostingPath)).isFile() || (await lstat(hostingPath)).isSymbolicLink()) stop('Hosting manifest must be a regular tracked file.');
  const hostingText = await readFile(hostingPath, 'utf8');
  const manifest = JSON.parse(hostingText);
  if (manifest.project_id !== SITE_TARGET.projectId || manifest.static?.directory !== 'dist') stop('Hosting identity or static directory does not match the selected Site.');
  const exec = (command, args, phase, env = process.env) => {
    const result = run(command,args,{cwd:root,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024});
    if (result.error || result.status !== 0) stop(`${phase} failed; no build settings were printed.`);
    return String(result.stdout ?? '').trim();
  };
  if (exec('git',['status','--porcelain=v1','--untracked-files=all'],'Source check')) stop('Commit the exact source before packaging.');
  const sha = exec('git',['rev-parse','HEAD'],'Source version');
  if (!SHA.test(sha)) stop('Source version is invalid.');
  const sourceTree = exec('git',['rev-parse','HEAD^{tree}'],'Source tree');
  if (!SHA.test(sourceTree)) stop('Source tree is invalid.');
  if (githubSha !== undefined) {
    if (exec('git',['cat-file','-t',githubSha],'GitHub source lookup') !== 'commit') stop('GitHub source must identify a commit.');
    if (exec('git',['rev-parse',`${githubSha}^{tree}`],'GitHub source tree') !== sourceTree) stop('GitHub and Sites source trees do not match.');
  }
  const unchanged = async () => {
    if (exec('git',['status','--porcelain=v1','--untracked-files=all'],'Source recheck') || exec('git',['rev-parse','HEAD'],'Source version recheck') !== sha || await readFile(hostingPath,'utf8') !== hostingText) stop('Source changed while building or packaging; no version was saved.');
  };
  if (build) {
    const env = { ...process.env, CI:'true' };
    for (const name of Object.keys(env)) if (name.startsWith('VITE_')) delete env[name];
    Object.assign(env, values, { VITE_DATA_MODE:'supabase', VITE_COLLABORATION_PREVIEW:'false' });
    for (const name of ['CLOUDFLARE_API_TOKEN','GITHUB_TOKEN','GH_TOKEN','SITES_TOKEN']) delete env[name];
    exec(process.platform==='win32'?'npm.cmd':'npm',['run','build'],'Connected production build',env);
  }
  const directory = join(root,'dist'), initialFiles = await staticFiles(directory);
  const code = (await Promise.all(initialFiles.filter(file=>/\.(?:js|html)$/.test(file.path)).map(file=>readFile(join(directory,file.path),'utf8')))).join('\n');
  if (!code.includes(values.VITE_SUPABASE_URL) || !code.includes(values.VITE_SUPABASE_PUBLISHABLE_KEY)) stop('Built assets do not include the approved public database connection.');
  await unchanged();
  const entryScripts = moduleEntryScripts(await readFile(join(directory,'index.html'),'utf8'));
  if (entryScripts.some(path => !initialFiles.some(file => '/' + file.path === path))) stop('Module entry script is missing from the static output.');
  const privacyEntryScripts = initialFiles.some(file => file.path === 'privacy.html')
    ? moduleEntryScripts(await readFile(join(directory, 'privacy.html'), 'utf8'))
    : undefined;
  if (privacyEntryScripts && (!privacyEntryScripts.length || privacyEntryScripts.some(path => !initialFiles.some(file => '/' + file.path === path)))) {
    stop('Privacy module entry script is missing from the static output.');
  }
  // This is a source/build record, not a deployment receipt or a live connection test.
  const release = { schemaVersion:1, kind:'build_source_record', repository:'hwasun-admin-team/hwasun-admin-platform', projectId:SITE_TARGET.projectId, githubSha:githubSha ?? null, sitesSha:sha, sourceTree, builtAt:new Date().toISOString(), entryScripts, ...(privacyEntryScripts ? { privacyEntryScripts } : {}) };
  await writeFile(join(directory,'release.json'), JSON.stringify(release,null,2)+'\n');
  const files = await staticFiles(directory);
  await mkdir(dirname(archive),{recursive:true});
  exec('tar',['-czf',archive,'--','.openai/hosting.json','dist'],'Static archive');
  const entries = exec('tar',['-tzf',archive],'Archive verification').split(/\r?\n/);
  if (!entries.includes('.openai/hosting.json') || !entries.includes('dist/index.html') || entries.some(name=>name!=='.openai/hosting.json'&&!name.startsWith('dist/'))) stop('Archive contains unexpected paths.');
  const archiveBytes = await readFile(archive);
  await unchanged();
  return { project_id:SITE_TARGET.projectId, commit_sha:sha, archive, archive_sha256:hash(archiveBytes), asset_hash:hash(JSON.stringify(files)), file_count:files.length };
}

async function hiddenSettings() {
  let terminal;
  if (process.stdin.isTTY) {
    terminal=spawnSync('stty',['-g'],{stdio:['inherit','pipe','pipe'],encoding:'utf8'});
    if(terminal.status!==0||!/^[a-f0-9:;]+$/i.test(terminal.stdout.trim()))stop('Cannot prepare hidden input.');
    if(spawnSync('stty',['-echo'],{stdio:['inherit','ignore','ignore']}).status!==0)stop('Cannot prepare hidden input.');
  }
  try {
    process.stdout.write('Ready for Sites public build settings JSON on stdin (input is hidden).\n');
    let input='';
    for await(const chunk of process.stdin){input+=chunk.toString();if(input.length>65536)stop('Build settings input is too large.');const index=input.indexOf('\n');if(index>=0){try{return JSON.parse(input.slice(0,index));}catch{stop('Build settings must be JSON.');}}}
    stop('Build settings input is required.');
  } finally {if(terminal)spawnSync('stty',[terminal.stdout.trim()],{stdio:['inherit','ignore','ignore']});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try {
    const args=packageArguments(process.argv.slice(2));
    const settings=await hiddenSettings();
    try {console.log(JSON.stringify(await packageSite({...args,settings}),null,2));}
    finally {delete settings.VITE_SUPABASE_PUBLISHABLE_KEY;}
  } catch(error){console.error(error instanceof SitePackageError?error.message:'Site packaging failed; no build settings were printed.');process.exitCode=1;}
}
