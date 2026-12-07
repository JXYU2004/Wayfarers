import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, stranger, questionnaire } from "./support/form-database.mjs";

const migration = await readFile(
  new URL(
    "../../supabase/migrations/20261207000000_recommendation_generations.sql",
    import.meta.url,
  ),
  "utf8",
);
const response = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
async function database() {
  const db = new PGlite();
  await db.exec(bootstrap + migrations.join("\n") + migration);
  return db;
}
async function asOwner(db, user, sql, params = []) {
  await db.exec("begin; set local role authenticated");
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    const result = await db.query(sql, params);
    await db.exec("commit");
    return result.rows;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}
const save = (db, input = questionnaire(), user = owner) =>
  asOwner(db, user, "select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(input),
  ]);
const load = async (db, user = owner) =>
  (await asOwner(db, user, "select public.load_my_recommendations() as state"))[0].state;
const claim = async (db, retry = false, user = owner) =>
  (await asOwner(db, user, "select public.claim_my_recommendations($1) as state", [retry]))[0]
    .state;
const finish = async (db, state, result = response, error = null, user = owner) =>
  (
    await asOwner(db, user, "select public.finish_my_recommendations($1,$2,$3::jsonb,$4) as ok", [
      state.generationId,
      state.leaseToken,
      result ? JSON.stringify(result) : null,
      error,
    ])
  )[0].ok;

test("reads never generate; overlapping claims share work and identical saves reuse persisted output", async () => {
  const db = await database();
  try {
    assert.equal((await load(db)).status, "missing-profile");
    await save(db);
    assert.equal((await load(db)).status, "missing");
    const first = await claim(db);
    assert.equal(first.status, "claimed");
    assert.deepEqual(first.input, questionnaire());
    assert.deepEqual(await claim(db), { status: "pending" });
    assert.equal(
      (await db.query("select count(*)::int n from wayfarers_private.recommendation_attempts"))
        .rows[0].n,
      1,
    );
    assert.equal(await finish(db, first), true);
    const ready = await load(db);
    assert.equal(ready.status, "ready");
    assert.deepEqual(ready.response, response);
    assert.equal("leaseToken" in ready, false);
    await save(db); // Stage 1 replaces the Form ID even with identical answers.
    assert.deepEqual(await load(db), ready);
    assert.deepEqual(await claim(db), ready);
  } finally {
    await db.close();
  }
});

test("generations retain their input snapshot while changed profiles get independent results", async () => {
  const db = await database();
  try {
    await save(db);
    const old = await claim(db);
    const edited = questionnaire({ destinations: ["Singapore"], styleNotes: "New trip" });
    await save(db, edited);
    assert.equal((await load(db)).status, "missing");
    const next = await claim(db);
    assert.notEqual(next.generationId, old.generationId);
    assert.deepEqual(next.input, edited);
    await finish(db, old);
    assert.equal((await load(db)).status, "pending");
    await finish(db, next);
    assert.deepEqual((await load(db)).input, edited);
    const rows = await asOwner(
      db,
      owner,
      "select profile_input from public.recommendation_generations order by created_at",
    );
    assert.deepEqual(
      rows.map((row) => row.profile_input),
      [questionnaire(), edited],
    );
  } finally {
    await db.close();
  }
});

test("failures and abandoned leases require explicit retry; stale completions cannot replace retries", async () => {
  const db = await database();
  try {
    await save(db);
    const first = await claim(db);
    assert.equal(await finish(db, first, null, "timeout"), true);
    assert.equal((await load(db)).status, "failed");
    assert.equal((await claim(db)).status, "failed");
    const retry = await claim(db, true);
    assert.equal(retry.generationId, first.generationId);
    assert.notEqual(retry.leaseToken, first.leaseToken);
    assert.equal(await finish(db, first), false);
    await db.exec(
      "update public.recommendation_generations set lease_expires_at=clock_timestamp()-interval '1 second'",
    );
    assert.equal((await load(db)).status, "failed");
    assert.equal((await claim(db)).status, "failed");
    assert.equal(await finish(db, retry), false);
    const third = await claim(db, true);
    await finish(db, third, null, "provider");
    const limited = await claim(db, true);
    assert.equal(limited.status, "rate-limited");
    assert.ok(limited.retryAfter > 0 && limited.retryAfter <= 600);
    await db.exec(
      "update wayfarers_private.recommendation_attempts set attempted_at=clock_timestamp()-interval '11 minutes'",
    );
    assert.equal((await claim(db, true)).status, "claimed");
  } finally {
    await db.close();
  }
});

test("RLS, RPC identity and lease ownership deny other users and direct writes", async () => {
  const db = await database();
  try {
    await save(db);
    const state = await claim(db);
    assert.deepEqual(
      await asOwner(db, stranger, "select * from public.recommendation_generations"),
      [],
    );
    assert.equal(await finish(db, state, response, null, stranger), false);
    await assert.rejects(
      asOwner(db, owner, "delete from public.recommendation_generations"),
      /permission denied/,
    );
    await assert.rejects(
      asOwner(db, owner, "select * from wayfarers_private.recommendation_attempts"),
      /permission denied/,
    );
    await assert.rejects(
      asOwner(db, "", "select public.claim_my_recommendations()"),
      /Authenticated owner/,
    );
    await db.exec("set role anon");
    await assert.rejects(db.query("select public.load_my_recommendations()"), /permission denied/);
    await db.exec("reset role");
    await db.query("delete from auth.users where id=$1", [owner]);
    assert.equal(
      (await db.query("select count(*)::int n from public.recommendation_generations")).rows[0].n,
      0,
    );
    assert.equal(
      (await db.query("select count(*)::int n from wayfarers_private.recommendation_attempts"))
        .rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
});
