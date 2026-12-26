import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, stranger, questionnaire } from "./support/form-database.mjs";

const additions = await Promise.all(
  [
    "20261209000000_ai_token_quota.sql",
    "20261209010000_recommendation_storage.sql",
    "20261209020000_recommendation_reads.sql",
  ].map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")),
);
const example = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
const { tripName, departureDate, returnDate, destinations, interests } = questionnaire();
const snapshot = { tripName, departureDate, returnDate, destinations, interests };

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + [...migrations, ...additions].join("\n"));
  return db;
}
async function save(db, userId = owner) {
  return (
    await db.query("select public.save_recommendation($1, $2::jsonb, $3::jsonb) as result", [
      userId,
      JSON.stringify(snapshot),
      JSON.stringify(example),
    ])
  ).rows[0].result;
}
async function authenticate(db, userId = owner) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
}
async function read(db, content = false) {
  return (await db.query("select public.read_my_latest_recommendation($1) as result", [content]))
    .rows[0].result;
}

test("newest-created selection, non-touching probe and display load work without a Form or quota row", async (t) => {
  const db = await database(t);
  const older = await save(db);
  const newer = await save(db);
  await save(db, stranger);
  await authenticate(db);
  await db.query("select public.load_my_recommendation($1)", [older.id]);
  const before = (
    await db.query("select id, last_accessed_at::text from public.recommendation order by id")
  ).rows;
  const probed = await read(db);
  assert.equal(probed.ownerId, owner);
  assert.deepEqual(probed.recommendation, {
    id: newer.id,
    createdAt: newer.created_at,
    tripName,
  });
  assert.deepEqual(
    (await db.query("select id, last_accessed_at::text from public.recommendation order by id"))
      .rows,
    before,
  );
  assert.deepEqual((await read(db, true)).recommendation.response, example);
  const after = (
    await db.query("select id, last_accessed_at::text from public.recommendation order by id")
  ).rows;
  assert.equal(
    after.find((r) => r.id === older.id).last_accessed_at,
    before.find((r) => r.id === older.id).last_accessed_at,
  );
  assert.notEqual(
    after.find((r) => r.id === newer.id).last_accessed_at,
    before.find((r) => r.id === newer.id).last_accessed_at,
  );
  assert.equal((await db.query("select count(*) from public.form")).rows[0].count, 0);
  assert.equal((await db.query("select count(*) from public.ai_token_quota")).rows[0].count, 0);
});

test("creation-time ties use ascending UUID and loading reselects after the probed result is evicted", async (t) => {
  const db = await database(t);
  const a = await save(db);
  const b = await save(db);
  // Administrator fixture setup only; ordinary roles cannot mutate provenance.
  await db.exec(`alter table public.recommendation disable trigger preserve_recommendation_snapshot;
    update public.recommendation set created_at = '2026-12-01Z';
    alter table public.recommendation enable trigger preserve_recommendation_snapshot;`);
  await authenticate(db);
  const probed = await read(db);
  assert.equal(probed.recommendation.id, [a.id, b.id].sort()[0]);
  await db.exec("reset role");
  await save(db);
  await save(db);
  const newest = await save(db);
  assert.equal(
    (
      await db.query("select count(*) from public.recommendation where id=$1", [
        probed.recommendation.id,
      ])
    ).rows[0].count,
    0,
  );
  await authenticate(db);
  assert.equal((await read(db, true)).recommendation.id, newest.id);
});

test("reads enforce ownership, grants and authenticated empty outcomes", async (t) => {
  const db = await database(t);
  await save(db);
  await authenticate(db, stranger);
  assert.equal(await read(db), null);
  assert.equal(await read(db, true), null);
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await assert.rejects(read(db), /Authenticated recommendation owner required/);
  for (const role of ["anon", "service_role"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(read(db), /permission denied/);
  }
  await db.exec("reset role");
  await authenticate(db);
  await db.exec("begin isolation level repeatable read");
  await assert.rejects(read(db, true), /READ COMMITTED/);
  await db.exec("rollback");
});
