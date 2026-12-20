// Used by npm run test:integration to start a local Next.js server against real local Supabase.
// webServer.env applies only to that test server, including the blank Gemini key below.
// Normal Vercel builds/deployments do not apply these overrides; Vercel's configured keys are unaffected.
import { defineConfig, devices } from "@playwright/test";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), true);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key?.startsWith("sb_publishable_") || url.includes("your-project")) {
  throw new Error("Configure the real local Supabase URL and publishable key in .env.local first.");
}
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
  throw new Error("The integration suite creates test users and Forms and only targets localhost.");
}

export default defineConfig({
  testDir: "./tests/integration",
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3002",
    // Auth tokens stay in memory/cookies, outside recorded HTTP traces.
    trace: "off",
  },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3002",
    url: "http://127.0.0.1:3002",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
      // Real Auth/SQL integration uses stored response fixtures, never paid generation.
      GEMINI_API_KEY: "",
    },
  },
});
