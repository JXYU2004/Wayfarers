import { spawn } from "node:child_process";
import { createServer } from "node:net";

async function availablePort() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close((error) => (error ? reject(error) : resolve(String(address.port))));
    });
  });
}

// Never load .env.local here. Inject blanks so Next cannot use a local or hosted
// credential during fixture/browser/build verification. Tests supply their own mocks.
const offline = {
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
  SUPABASE_SECRET_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  GEMINI_API_KEY: "",
  GEMINI_MODEL: "",
  SAVE_RATE_LIMIT_REDIS_URL: "",
  SAVE_RATE_LIMIT_REDIS_TOKEN: "",
  KV_REST_API_URL: "",
  KV_REST_API_TOKEN: "",
  KV_REST_API_READ_ONLY_TOKEN: "",
  REDIS_URL: "",
  SAVE_RATE_LIMIT_MAX: "10",
  SAVE_RATE_LIMIT_WINDOW_SECONDS: "60",
  NEXT_TELEMETRY_DISABLED: "1",
};
const checks = {
  unit: ["test", ["--maxWorkers=2"], "test"],
  database: ["test:db", [], "test"],
  concurrency: ["test:db:concurrency", [], "test"],
  auth: ["test:auth", [], "development"],
  browser: ["test:e2e", [], "development"],
  types: ["typecheck", [], "test"],
  lint: ["lint", [], "test"],
  build: ["build", [], "production"],
};
const selected = process.argv.slice(2);
if (!selected.length) selected.push(...Object.keys(checks));
const npm = process.env.npm_execpath;
if (!npm || selected.some((name) => !Object.hasOwn(checks, name))) {
  console.error(
    "Use npm run verify:deployment -- [unit database concurrency auth browser types lint build]",
  );
  process.exitCode = 1;
} else {
  const results = [];
  for (const name of selected) {
    const [script, args, mode] = checks[name];
    const authEnvironment =
      name === "auth"
        ? { WAYFARERS_AUTH_PORT: process.env.WAYFARERS_AUTH_PORT ?? (await availablePort()) }
        : {};
    console.log(`\nChecking ${name}`);
    const code = await new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        [npm, "run", script, ...(args.length ? ["--", ...args] : [])],
        {
          env: {
            ...process.env,
            ...offline,
            ...authEnvironment,
            NODE_ENV: mode,
            SAVE_RATE_LIMIT_STORE: mode === "production" ? "redis" : "memory",
          },
          stdio: "inherit",
          windowsHide: true,
        },
      );
      child.on("error", () => resolve(1));
      child.on("close", (status) => resolve(status ?? 1));
    });
    results.push({ name, code });
  }
  console.log("\nVerification results:");
  for (const { name, code } of results)
    console.log(`${name}: ${code === 0 ? "PASS" : `FAILED (${code})`}`);
  process.exitCode = results.some(({ code }) => code !== 0) ? 1 : 0;
}
