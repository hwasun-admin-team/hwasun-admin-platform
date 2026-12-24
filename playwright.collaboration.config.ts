import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/collaboration-e2e',
  use: { baseURL: 'http://127.0.0.1:4173', launchOptions: { executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] } },
  webServer: {
    command: 'npm run dev:collab', url: 'http://127.0.0.1:4173', reuseExistingServer: false,
    env: { COLLAB_OFFLINE: '1', VITE_DATA_MODE: 'supabase', VITE_SUPABASE_URL: 'https://preview-must-not-connect.invalid', VITE_SUPABASE_PUBLISHABLE_KEY: 'synthetic-must-not-leak' },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
  ],
});
