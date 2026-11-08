// All preview modes are deliberately disconnected from the institution's DB.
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
