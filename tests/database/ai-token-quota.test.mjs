import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, stranger } from "./support/form-database.mjs";

const migration = await readFile(
  new URL("../../supabase/migrations/20261208000000_ai_token_quota.sql", import.meta.url),
  "utf8",
);
const unknownUser = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + migrations.join("\n") + migration);
  return db;
}

test("quota schema has four columns and defaults without activating or initializing users", async (t) => {
  const db = await database(t);
  await db.query("insert into auth.users(id) values ($1)", [unknownUser]);
  assert.equal(
    (await db.query("select count(*)::int as n from public.ai_token_quota")).rows[0].n,
    0,
  );
  const columns = await db.query(
    "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'ai_token_quota' order by ordinal_position",
  );
  assert.deepEqual(
    columns.rows.map((row) => row.column_name),
    ["user_id", "weekly_limit", "tokens_left", "reset_at"],
  );
  const { rows } = await db.query(
    "insert into public.ai_token_quota(user_id) values ($1) returning *",
    [owner],
  );
  assert.deepEqual(rows[0], {
    user_id: owner,
    weekly_limit: 30000,
    tokens_left: 30000,
    reset_at: null,
  });
  const functions = await db.query(
    "select to_regprocedure('public.reserve_ai_tokens(uuid,uuid,integer)') as reserve, to_regprocedure('public.settle_ai_tokens(uuid,uuid,integer)') as settle, to_regprocedure('public.load_my_ai_quota()') as load",
  );
  assert.deepEqual(functions.rows[0], { reserve: null, settle: null, load: null });
});

test("invalid balances, duplicate users and missing Auth references are rejected", async (t) => {
  const db = await database(t);
  for (const [limit, balance] of [
    [0, 0],
    [-1, 0],
    [30000, -1],
    [30000, 30001],
    [50, 51],
  ]) {
    await assert.rejects(
      db.query(
        "insert into public.ai_token_quota(user_id, weekly_limit, tokens_left) values ($1, $2, $3)",
        [owner, limit, balance],
      ),
      { code: "23514" },
    );
  }
  await assert.rejects(
    db.query("insert into public.ai_token_quota(user_id) values ($1)", [unknownUser]),
    { code: "23503" },
  );
  await db.query("insert into public.ai_token_quota(user_id) values ($1)", [owner]);
  await assert.rejects(
    db.query("insert into public.ai_token_quota(user_id) values ($1)", [owner]),
    { code: "23505" },
  );
  await assert.rejects(db.exec("insert into public.ai_token_quota(user_id) values (null)"), {
    code: "23502",
  });
  await db.query(
    "insert into public.ai_token_quota(user_id, weekly_limit, tokens_left) values ($1, 50, 0)",
    [stranger],
  );
});

test("authenticated owners can only read their own row; browser writes are denied and deletion cascades", async (t) => {
  const db = await database(t);
  await db.query("insert into public.ai_token_quota(user_id) values ($1), ($2)", [owner, stranger]);
  // Both fixture users are anonymous Auth identities, using the authenticated role.
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  assert.deepEqual((await db.query("select user_id from public.ai_token_quota")).rows, [
    { user_id: owner },
  ]);
  assert.equal(
    (await db.query("select * from public.ai_token_quota where user_id = $1", [stranger])).rows
      .length,
    0,
  );
  for (const sql of [
    "insert into public.ai_token_quota(user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')",
    "update public.ai_token_quota set tokens_left = 0",
    "delete from public.ai_token_quota",
  ])
    await assert.rejects(db.exec(sql), { code: "42501" });
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [stranger]);
  assert.deepEqual((await db.query("select user_id from public.ai_token_quota")).rows, [
    { user_id: stranger },
  ]);
  await db.exec("set role anon");
  await assert.rejects(db.exec("select * from public.ai_token_quota"), { code: "42501" });
  await db.exec("reset role");
  await db.query("delete from auth.users where id = $1", [owner]);
  assert.deepEqual((await db.query("select user_id from public.ai_token_quota")).rows, [
    { user_id: stranger },
  ]);
});
