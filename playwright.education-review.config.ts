import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/review-e2e",
  outputDir: "test-results/education-review",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4195",
    launchOptions: {
      executablePath:
        process.env.CHROMIUM_PATH ||
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
    },
    screenshot: "only-on-failure",
  },
  webServer: {
    command:
      "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4195 --strictPort",
    url: "http://127.0.0.1:4195",
    reuseExistingServer: false,
    env: { VITE_DATA_MODE: "demo", VITE_COLLABORATION_PREVIEW: "false" },
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 } } },
  ],
});
