import { defineConfig } from "@playwright/test";

// Runs against a DISPOSABLE backend/frontend pair (defaults: backend :8001 with its own data dir, dev server :5174 built with
// VITE_API_URL=http://localhost:8001). The specs reset and fault the simulator, so never point them at a backend whose state matters.
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5174", headless: true },
});
