import { defineConfig, devices } from "@playwright/test";
import { authOrigin, authPort } from "./tests/support/auth-origin";

export default defineConfig({
  testDir: "./tests/auth-e2e",
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: authOrigin,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node tests/support/supabase-server.mjs",
      url: "http://127.0.0.1:54329/__test/state",
      reuseExistingServer: false,
    },
    {
      command: `npm run dev -- --hostname 127.0.0.1 --port ${authPort}`,
      url: authOrigin,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54329",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local_protocol_fixture",
        SUPABASE_SECRET_KEY: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        GEMINI_API_KEY: "",
      },
    },
  ],
});
