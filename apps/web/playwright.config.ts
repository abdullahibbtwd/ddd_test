import { defineConfig, devices } from "@playwright/test";
import { loadMyposE2eKeys, MYPOS_E2E_CHECKOUT_URL } from "./e2e/mypos-keys.js";

const PORT = 5173;
// Prefer IPv4; allow PW_API_PORT when :3000 is occupied by another local app.
const HOST = "127.0.0.1";
const API_PORT = Number(process.env.PW_API_PORT ?? 3000);
const API_ORIGIN = `http://${HOST}:${API_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  // Session gate: skip screenshot-only specs to save time. Behavior specs stay on.
  // Set PW_SCREENSHOTS=1 to capture evidence (Task 22 step 8, etc.).
  testIgnore:
    process.env.PW_SCREENSHOTS === "1"
      ? []
      : ["**/*-screenshots.spec.ts", "**/screenshots.spec.ts"],
  use: {
    baseURL: `http://${HOST}:${PORT}`,
    locale: "bg-BG",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "phone-390",
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true },
    },
  ],
  webServer: [
    {
      command: `pnpm --filter @ddcrm/api exec nest start`,
      url: `${API_ORIGIN}/api/health`,
      // Always start with E2E=1 so login throttle does not flake the suite.
      // Default: start a fresh API (reuseExistingServer false) so a stale dev
      // server without E2E=1 cannot cause login throttling failures.
      // Opt in to reuse with PW_REUSE=1 for local debugging against an existing stack.
      reuseExistingServer: process.env.PW_REUSE === "1",
      timeout: 180_000,
      cwd: "../..",
      env: {
        ...process.env,
        E2E: "1",
        API_PORT: String(API_PORT),
        // Month fixtures and e2e/month.spec.ts are pinned to November 2026.
        // Without this, a later wall-clock month marks that due month closed
        // and the upcoming tile drops to 0.
        SCHEDULING_FIXED_NOW: "2026-11-15T12:00:00.000Z",
        // Task 32: throw-away myPOS pack so the payment-link flow is testable
        // offline (the spec signs the webhook with the same key).
        MYPOS_CONFIG_PACK: loadMyposE2eKeys().configPack,
        MYPOS_CHECKOUT_URL: MYPOS_E2E_CHECKOUT_URL,
        // A developer .env may hold a tunnel URL; the e2e run must not use it.
        MYPOS_NOTIFY_URL: "",
      },
    },
    {
      // Dev server: /dev/styleguide only exists outside production.
      command: `pnpm exec vite --port ${PORT} --host ${HOST} --strictPort`,
      url: `http://${HOST}:${PORT}`,
      reuseExistingServer: process.env.PW_REUSE === "1",
      timeout: 120_000,
      env: {
        ...process.env,
        VITE_API_PROXY_TARGET: API_ORIGIN,
      },
    },
  ],
});
