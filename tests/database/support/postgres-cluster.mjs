import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

function launch(command, args, env = process.env) {
  const child = spawn(command, args, { env, windowsHide: true, stdio: "pipe" });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  child.stdin.on("error", () => {}); // Early SQL errors can close stdin first.
  const timer = setTimeout(() => child.kill(), 30000);
  const done = new Promise((resolve, reject) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${path.basename(command)} failed (${code}): ${stderr.trim()}`));
    });
  });
  // A background writer may fail before the test reaches its eventual await.
  done.catch(() => {});
  return { child, done, output: () => stdout };
}

async function run(command, args) {
  // pg_ctl's server can inherit pipe handles on Windows after pg_ctl exits.
  // No pipes here: otherwise waiting for their closure waits for the server.
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 30000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} failed (${code})`));
    });
  });
}

export async function waitFor(check, description) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

export async function postgresCluster() {
  // Always create a disposable cluster. Never connect to a configured user DB.
  const bin =
    process.env.PG_BIN ??
    (process.platform === "win32" ? "C:\\Program Files\\PostgreSQL\\18\\bin" : "");
  const executable = (name) =>
    path.join(bin, `${name}${process.platform === "win32" ? ".exe" : ""}`);
  if (bin) {
    await access(executable("initdb")).catch(() => {
      throw new Error(
        "PostgreSQL binaries unavailable. Set PG_BIN to a directory containing initdb, pg_ctl and psql.",
      );
    });
  }
  const root = await mkdtemp(path.join(tmpdir(), "wayfarers-postgres-"));
  const data = path.join(root, "data");
  const log = path.join(root, "postgres.log");
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const tasks = new Set();
  let started = false;
  const close = async () => {
    for (const task of tasks) task.child.stdin.end("rollback;\n\\q\n");
    await Promise.allSettled([...tasks].map((task) => task.done));
    if (started) await run(executable("pg_ctl"), ["-D", data, "-m", "immediate", "-w", "stop"]);
    // root is the absolute path returned by mkdtemp under the OS temp directory.
    if (
      path.dirname(root) !== path.resolve(tmpdir()) ||
      !path.basename(root).startsWith("wayfarers-postgres-")
    ) {
      throw new Error("Refusing to remove an unexpected temporary cluster path");
    }
    await rm(root, { recursive: true, force: true });
  };
  try {
    await run(executable("initdb"), [
      "-D",
      data,
      "-U",
      "postgres",
      "--auth-local=trust",
      "--auth-host=trust",
      "--encoding=UTF8",
      "--no-locale",
    ]);
    await run(executable("pg_ctl"), [
      "-D",
      data,
      "-l",
      log,
      "-o",
      `-h 127.0.0.1 -p ${port} -F -c unix_socket_directories=''`,
      "-w",
      "start",
    ]);
    started = true;
  } catch (error) {
    const details = await readFile(log, "utf8").catch(() => "");
    await close();
    throw new Error(`${error.message}\n${details}`, { cause: error });
  }
  function session(sql, name = "wayfarers-check", keepOpen = false) {
    const task = launch(
      executable("psql"),
      [
        "-X",
        "-q",
        "-A",
        "-t",
        "-w",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-f",
        "-",
      ],
      {
        ...process.env,
        PGAPPNAME: name,
        PGCLIENTENCODING: "UTF8",
        PGOPTIONS: "-c statement_timeout=15000 -c timezone=UTC",
      },
    );
    tasks.add(task);
    task.done.finally(() => tasks.delete(task)).catch(() => {});
    if (keepOpen) task.child.stdin.write(sql);
    else task.child.stdin.end(sql);
    return task;
  }
  return { session, query: (sql) => session(sql).done, close };
}
