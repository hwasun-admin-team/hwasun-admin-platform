import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/auth-e2e",
  use: {
    baseURL: "http://127.0.0.1:4181",
    trace: "off",
    screenshot: "off",
    video: "off",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    },
  },
  webServer: {
    command: "npm run dev -- --port 4181",
    url: "http://127.0.0.1:4181",
    env: {
      VITE_DATA_MODE: "supabase",
      VITE_SUPABASE_URL: "https://gbqmrsyjxdoyusfcjlna.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test-only",
    },
    reuseExistingServer: false,
  },
});
