import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, owner, stranger } from "./support/form-database.mjs";

const migration = await readFile(
  new URL("../../supabase/migrations/20261208000000_ai_token_quota.sql", import.meta.url),
  "utf8",
);
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + migration);
  return db;
}
async function reserve(db, id = first, tokens = 4835) {
  return (
    await db.query("select public.reserve_ai_tokens($1, $2, $3) as result", [owner, id, tokens])
  ).rows[0].result;
}
async function settle(db, id = first, actual = 1524) {
  return (
    await db.query("select public.settle_ai_tokens($1, $2, $3) as result", [owner, id, actual])
  ).rows[0].result;
}

test("one active generation, exact usage charging and duplicate-refund protection", async (t) => {
  const db = await database(t);
  const competing = await Promise.all([reserve(db), reserve(db, second)]);
  assert.deepEqual(
    competing.map((result) => result.kind),
    ["reserved", "busy"],
  );
  assert.equal(competing[0].tokensLeft, 25165);
  const periodHours = (
    await db.query(
      "select extract(epoch from (reset_at - now())) / 3600 as hours from public.ai_token_quota",
    )
  ).rows[0].hours;
  assert.ok(Math.abs(Number(periodHours) - 168) < 0.01);
  assert.equal((await settle(db)).tokensLeft, 28476);
  assert.equal((await settle(db)).kind, "ignored");
  assert.equal((await reserve(db, second, 6000)).tokensLeft, 22476);
});

test("insufficient budgets do not start a cycle; failed or expired requests cannot create refunds", async (t) => {
  const db = await database(t);
  assert.deepEqual(await reserve(db, first, 31000), {
    kind: "exhausted",
    weeklyLimit: 30000,
    tokensLeft: 30000,
    resetAt: null,
  });
  await reserve(db);
  assert.equal((await settle(db, first, null)).tokensLeft, 25165);
  await reserve(db, second);
  await db.exec(
    "update public.ai_token_quota set reservation_expires_at = now() - interval '1 second'",
  );
  assert.equal((await reserve(db)).tokensLeft, 15495);
  assert.equal((await settle(db, second)).kind, "ignored");
  assert.equal((await settle(db)).tokensLeft, 18806);
  await db.exec("update public.ai_token_quota set tokens_left = 1000");
  assert.equal((await reserve(db, second)).kind, "exhausted");
});

test("missed weeks restore one allowance on the original schedule and ignore old completions", async (t) => {
  const db = await database(t);
  await reserve(db);
  await db.exec("update public.ai_token_quota set reset_at = now() - interval '20 days'");
  const previous = (await db.query("select reset_at from public.ai_token_quota")).rows[0].reset_at;
  const next = await reserve(db, second);
  assert.equal(next.tokensLeft, 25165);
  assert.equal(Date.parse(next.resetAt) - new Date(previous).getTime(), 21 * 86400000);
  assert.equal((await settle(db)).kind, "ignored");
  assert.equal((await settle(db, second)).tokensLeft, 28476);
});

test("browser roles may only read their own public balance and cannot alter accounting", async (t) => {
  const db = await database(t);
  await reserve(db);
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub', '${stranger}', false)`,
  );
  assert.equal(
    (await db.query("select user_id, tokens_left from public.ai_token_quota")).rows.length,
    0,
  );
  await db.exec(`select set_config('request.jwt.claim.sub', '${owner}', false)`);
  assert.equal(
    (await db.query("select public.load_my_ai_quota() as quota")).rows[0].quota.tokensLeft,
    25165,
  );
  await assert.rejects(
    db.exec("update public.ai_token_quota set tokens_left = 30000"),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select public.settle_ai_tokens($1, $2, 0)", [owner, first]),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select public.reserve_ai_tokens($1, $2, 4835)", [owner, second]),
    /permission denied/,
  );
});
