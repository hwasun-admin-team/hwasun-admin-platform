// All preview modes are deliberately disconnected from the institution's DB.
export function previewBuildTarget(root, args, environment) {
  if (args.length === 1 && args[0] === '--check') return `${root.replace(/\/$/, '')}/.cache/cloudflare-preview`;
  if (args.length !== 0) throw new Error('지원하지 않는 빌드 옵션입니다.');
  // This is an operator attestation, not a substitute for verifying Cloudflare.
  // A new Git-connected Pages project must fail its first build, before assets exist.
  if (environment.CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED !== 'true') {
    throw new Error('첫 배포 잠금: 빌드 프로세스에 CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED의 정확한 문자열 true가 없습니다. Pages production/preview의 Fail closed와 모든 호스트의 Access 보호를 저장·재확인한 뒤 해당 빌드 환경에 설정하세요. 앞의 preflight 상태와 실제 커밋·환경을 대조하세요. 계정 없는 검사는 npm run cloudflare:check를 사용하세요.');
  }
  return `${root.replace(/\/$/, '')}/dist`;
}

export function isolatePreviewEnvironment(environment = process.env) {
  for (const key of Object.keys(environment)) if (key.startsWith('VITE_')) delete environment[key];
  environment.VITE_DATA_MODE = 'demo';
  environment.VITE_SUPABASE_URL = '';
  environment.VITE_SUPABASE_PUBLISHABLE_KEY = '';
  environment.VITE_COLLABORATION_PREVIEW = 'true';
}

export function previewViteOptions(root) {
  return {
    root, envDir: false,
    define: {
      'import.meta.env.VITE_DATA_MODE': JSON.stringify('demo'),
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(''),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(''),
      'import.meta.env.VITE_COLLABORATION_PREVIEW': JSON.stringify('true'),
    },
    server: { host: '127.0.0.1', port: 4173, strictPort: false, open: false },
    build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  };
}
