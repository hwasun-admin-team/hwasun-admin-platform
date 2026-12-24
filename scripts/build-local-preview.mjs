// Build an offline copy of the same UI, separately from the signed-in app.
// The normal entry never imports the copy. Only the loopback viewer unpacks it.
import { build } from 'vite';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePack } from './auto-preview.mjs';

export function localPreviewBundle(){
  let root, output, enabled;
  return {
    name: 'hwasun-local-preview',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      enabled = config.mode === 'production' && !config.build.ssr && !config.build.lib &&
        config.define?.['import.meta.env.VITE_COLLABORATION_PREVIEW'] !== '"true"';
    },
    async writeBundle(options, bundle) {
      if (!enabled || !options.dir || !bundle['index.html']) return;
      output = options.dir;
      // Use Vite's built-in transforms only. No .env, auth configuration,
      // external files from public/, sourcemaps, or server code in this build.
      const result = await build({
        configFile:false, root, envDir:false, envPrefix:'HWASUN_UNUSED_', publicDir:false,
        base:'./', logLevel:'error',
        define:{
          'import.meta.env.DEV':'true', 'import.meta.env.PROD':'false',
          'import.meta.env.VITE_DATA_MODE':'"demo"',
          'import.meta.env.VITE_SUPABASE_URL':'""',
          'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':'""',
          'import.meta.env.VITE_COLLABORATION_PREVIEW':'"true"',
          '__TEAM_PREVIEW__':'window.__TEAM_PREVIEW__',
        },
        build:{write:false, sourcemap:false, target:'esnext', reportCompressedSize:false,
          rollupOptions:{input:join(root,'scripts/collaboration-entry.ts')}},
      });
      const files = Object.create(null);
      let entry;
      for(const part of result.output) {
        if(part.type === 'chunk' && part.isEntry) entry = part;
        const bytes = Buffer.from(part.type === 'chunk' ? part.code : part.source);
        for(const key of ['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY']){
          const value=process.env[key];
          if(value?.length>10 && bytes.includes(value)) throw Error('DB setting in offline UI');
        }
        files[part.fileName] = bytes.toString('base64');
      }
      const styles=[...entry.viteMetadata.importedCss];
      const packet=gzipSync(JSON.stringify({entry:entry.fileName,styles,files}),{level:6});
      const digest=createHash('sha256').update(packet).digest('hex');
      decodePack(packet,digest);
      const page=join(output,'index.html');
      const html=await readFile(page,'utf8');
      if(!html.includes('</head>')) throw Error('Missing production head');
      await mkdir(join(output,'local-ui'), {recursive:true});
      await writeFile(join(output,'local-ui',digest+'.bin'),packet);
      await writeFile(page,html.replace('</head>','<meta name="hwasun-local-ui" content="'+digest+'">\n  </head>'));
    },
  };
}
