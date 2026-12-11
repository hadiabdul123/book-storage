import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/affine",
  workers: 1,
  timeout: 120000,
  expect: { timeout: 20000 },
  use: { baseURL: process.env.AFFINE_OFFLINE_PREVIEW || "http://127.0.0.1:4199", actionTimeout: 12000, channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: process.env.AFFINE_OFFLINE_PREVIEW ? undefined : [{
    command: "npm run dev -- --port 4199 --strictPort",
    url: "http://127.0.0.1:4199", reuseExistingServer: !process.env.CI,
    env: { VITE_SUPABASE_URL: "https://YOUR_PROJECT.supabase.co", VITE_BASE_PATH: "/" },
  }, {
    command: "npm run dev -- --port 4201 --strictPort",
    url: "http://127.0.0.1:4201", reuseExistingServer: !process.env.CI,
    env: { VITE_SUPABASE_URL: "https://cloud.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key", VITE_BASE_PATH: "/" },
  }],
  projects: [
    { name: "desktop", testMatch: ["workspace.spec.ts", "sheet.spec.ts", "pages.spec.ts", "transfers.spec.ts", "document-media.spec.ts"], use: devices["Desktop Chrome"] },
    { name: "tablet", testMatch: ["workspace.spec.ts", "sheet.spec.ts", "pages.spec.ts", "transfers.spec.ts", "document-media.spec.ts"], use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: "two devices", testMatch: "sync.spec.ts", use: { baseURL: "http://127.0.0.1:4201" } },
  ],
});
