import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Page, Response } from "@playwright/test";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

// Administrator access is restricted to localhost test setup/teardown. The app
// and the scenario itself continue to use publishable keys and user sessions.
export async function localTestDatabase() {
  const cli = path.join(homedir(), ".cache", "wayfarers-supabase", "cli-3.5.0", "supabase");
  const options = { windowsHide: true, timeout: 20_000 };
  const mapped = await exec("wsl", ["-d", "Ubuntu", "--exec", "wslpath", "-a", "-u", cli], options);
  const status = await exec(
    "wsl",
    [
      "-d",
      "Ubuntu",
      "--cd",
      root,
      "--exec",
      "env",
      "SUPABASE_TELEMETRY_DISABLED=1",
      "SUPABASE_NO_UPDATE_NOTIFIER=1",
      mapped.stdout.trim(),
      "status",
      "--output-format",
      "json",
    ],
    options,
  );
  const state = JSON.parse(status.stdout);
  const api = new URL(state.env.API_URL);
  const db = new URL(state.env.DB_URL);
  if (
    !["localhost", "127.0.0.1"].includes(db.hostname) ||
    !["localhost", "127.0.0.1"].includes(api.hostname) ||
    api.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin
  ) {
    throw new Error("Cleanup requires the same local Supabase stack targeted by the test.");
  }
  const binary = path.join(
    process.env.PG_BIN ?? "C:\\Program Files\\PostgreSQL\\18\\bin",
    "psql.exe",
  );
  return {
    query(sql: string): Promise<string> {
      return new Promise((resolve, reject) => {
        const child = spawn(
          binary,
          [
            "-X",
            "-q",
            "-A",
            "-t",
            "-w",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            db.hostname,
            "-p",
            db.port,
            "-U",
            decodeURIComponent(db.username),
            "-d",
            db.pathname.slice(1),
          ],
          {
            windowsHide: true,
            env: {
              ...process.env,
              PGPASSWORD: decodeURIComponent(db.password),
              PGCONNECT_TIMEOUT: "5",
              PGOPTIONS: "-c statement_timeout=10000",
              PGCLIENTENCODING: "UTF8",
            },
            stdio: "pipe",
          },
        );
        let output = "";
        let error = "";
        const timer = setTimeout(() => child.kill(), 15_000);
        child.stdout.setEncoding("utf8").on("data", (value) => {
          output += value;
        });
        child.stderr.setEncoding("utf8").on("data", (value) => {
          error += value;
        });
        child.stdin.on("error", () => {});
        child.once("error", (cause) => {
          clearTimeout(timer);
          reject(cause);
        });
        child.once("close", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(output.trim());
          else reject(new Error(`Local test-data query failed: ${error.trim()}`));
        });
        child.stdin.end(sql);
      });
    },
  };
}

interface TestData {
  marker: string;
  destinations: string[];
  registerUser(id: string): void;
}

export async function withLocalTestData<T>(
  page: Page,
  run: (data: TestData) => Promise<T>,
): Promise<T> {
  const db = await localTestDatabase();
  const existingUsers = new Set<string>(
    JSON.parse(await db.query("select coalesce(json_agg(id),'[]'::json) from auth.users;")),
  );
  const runId = randomUUID();
  const marker = `Local integration check ${runId}`;
  const destinations = [`Integration ${runId} place A`, `Integration ${runId} place B`];
  const createdUsers = new Set<string>();
  const registerUser = (id: string) => {
    if (!uuid.test(id) || existingUsers.has(id))
      throw new Error("Refusing to clean an existing or invalid user ID.");
    createdUsers.add(id);
  };
  const pending: Promise<void>[] = [];
  const observeSignup = (response: Response) => {
    const address = new URL(response.url());
    if (
      address.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin &&
      address.pathname === "/auth/v1/signup" &&
      response.ok() &&
      response.request().method() === "POST"
    ) {
      const task = response.json().then((body) => {
        if (body.user?.id) registerUser(body.user.id);
      });
      task.catch(() => {});
      pending.push(task);
    }
  };
  page.on("response", observeSignup);
  try {
    return await run({ marker, destinations, registerUser });
  } finally {
    // Capture successful browser signups even if the first save/assertion fails.
    page.off("response", observeSignup);
    const registrations = await Promise.allSettled(pending);
    const ids = [...createdUsers].map((id) => `${literal(id)}::uuid`).join(",");
    const owners = ids ? `array[${ids}]::uuid[]` : "array[]::uuid[]";
    const locations = destinations.map(literal).join(",");
    await db.query(`begin;
      do $$ begin
        if exists (select 1 from public.form where user_id = any(${owners})
                   and json ->> 'styleNotes' is distinct from ${literal(marker)}) then
          raise exception 'Refusing to remove a Form outside this test run';
        end if;
        if exists (select 1 from auth.users where id = any(${owners}) and is_anonymous is not true) then
          raise exception 'Refusing to remove a non-anonymous account';
        end if;
      end $$;
      -- Account deletion cascades Forms, answer rows and owned archived data.
      delete from auth.users where id = any(${owners});
      delete from public.location l where l.location in (${locations})
        and not exists (select 1 from public.destination d where d.location = l.location);
      do $$ begin
        if exists (select 1 from public.form where user_id = any(${owners}))
           or exists (select 1 from auth.users where id = any(${owners})) then
          raise exception 'Integration test data was not fully removed';
        end if;
      end $$;
      commit;`);
    const failedRegistration = registrations.find((result) => result.status === "rejected");
    if (failedRegistration?.status === "rejected") throw failedRegistration.reason;
  }
}
