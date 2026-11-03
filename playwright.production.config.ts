import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/production-e2e",
  use: {
    baseURL: "http://127.0.0.1:4182",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    },
  },
  webServer: {
    command:
      "npm run build -- --outDir .cache/production-guard && npm run preview -- --outDir .cache/production-guard --port 4182",
    url: "http://127.0.0.1:4182",
    env: {
      VITE_DATA_MODE: "demo",
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_PUBLISHABLE_KEY: "",
    },
    reuseExistingServer: false,
  },
});
