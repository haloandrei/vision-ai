import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:3344",
    trace: "retain-on-failure"
  },
  webServer: {
    command: "DATA_FILE=./test-results/e2e-vision-ai.json DEV_BYPASS_AUTH=true npm start",
    url: "http://127.0.0.1:3344/health",
    reuseExistingServer: true,
    timeout: 30_000
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } }
  ]
});
