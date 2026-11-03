import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/cloud-e2e",
  use: {
    baseURL: "http://127.0.0.1:4174",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    },
  },
  webServer: {
    command: "npm run dev -- --port 4174",
    url: "http://127.0.0.1:4174",
    env: {
      VITE_DATA_MODE: "supabase",
      VITE_SUPABASE_URL: "https://gbqmrsyjxdoyusfcjlna.supabase.co",
      VITE_SUPABASE_PUBLISHABLE_KEY: "",
    },
    reuseExistingServer: false,
  },
});
