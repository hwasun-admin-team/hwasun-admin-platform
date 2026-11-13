import { defineConfig } from "@playwright/test";
export default defineConfig({
  // Run two isolated browser workers in release CI; keep the local default.
  workers: process.env.CI ? 2 : undefined,
  testDir: "tests/e2e",
  use: {
    baseURL: "http://127.0.0.1:4180",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    },
  },
  webServer: {
    command: "npm run dev -- --port 4180",
    url: "http://127.0.0.1:4180",
    reuseExistingServer: false,
    env: { VITE_DATA_MODE: "demo" },
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 } } },
  ],
});
