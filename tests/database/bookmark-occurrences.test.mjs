import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, owner, stranger, questionnaire } from "./support/form-database.mjs";

const directory = new URL("../../supabase/migrations/", import.meta.url);
const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
const scripts = await Promise.all(names.map((name) => readFile(new URL(name, directory), "utf8")));
// Test the bookmark migration itself, independent of newer migrations.
const bookmarkMigration = names.indexOf("20261223010000_saved_place_occurrences.sql");
const extra = scripts[bookmarkMigration];
const output = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
const category = "culture_and_heritage";
const place = output.categories[category][0];
let generationNumber = 0;
async function database(t, legacy = false) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + scripts.slice(0, legacy ? bookmarkMigration : undefined).join("\n"));
  return db;
}
async function role(db, id = owner) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}
async function generation(db, user = owner, response = output) {
  await db.exec("reset role");
  const answers = questionnaire({ tripName: `Spring holiday ${++generationNumber}` });
  const { tripName, departureDate, returnDate, destinations, interests } = answers;
  return (
    await db.query(
      "select public.save_recommendation($1,$2::jsonb,$3::jsonb,$4::jsonb) as result",
      [
        user,
        JSON.stringify({
          tripName,
          departureDate,
          returnDate,
          destinations,
          interests,
        }),
        JSON.stringify(response),
        JSON.stringify({ version: 1, answers }),
      ],
    )
  ).rows[0].result;
}
async function save(db, id, selected = place, key = category, index = 0, country = "Japan") {
  return (
    await db.query("select public.save_my_place($1,$2::jsonb,$3,$4,$5) as result", [
      country,
      JSON.stringify(selected),
      id,
      key,
      index,
    ])
  ).rows[0].result;
}

test("migration preserves legacy copies and the existing two-argument writer", async (t) => {
  const db = await database(t, true);
  await role(db);
  const legacy = (
    await db.query("select public.save_my_place('Japan',$1::jsonb) as result", [
      JSON.stringify(place),
    ])
  ).rows[0].result;
  await db.exec("reset role");
  await db.exec(extra);
  await role(db);
  const rows = (await db.query("select * from public.saved_places")).rows;
  assert.equal(rows[0].id, legacy.id);
  assert.deepEqual(rows[0].place, place);
  for (const field of ["source_generation_id", "source_category", "source_index"])
    assert.equal(rows[0][field], null);
  assert.equal(
    (
      await db.query("select public.save_my_place('Japan',$1::jsonb) as result", [
        JSON.stringify(place),
      ])
    ).rows[0].result.source_generation_id,
    null,
  );
});

test("occurrence saves are idempotent without touching LRU, Forms or quota", async (t) => {
  const db = await database(t);
  const source = await generation(db);
  await role(db);
  const before = (await db.query("select last_accessed_at::text from public.recommendation")).rows;
  const first = await save(db, source.id);
  const retry = await save(db, source.id, place, category, 0, "Italy");
  assert.equal(first.id, retry.id);
  assert.equal(retry.country, "Japan");
  assert.equal(first.source_generation_id, source.id);
  assert.equal(first.source_category, category);
  assert.equal(first.source_index, 0);
  assert.deepEqual(
    (await db.query("select last_accessed_at::text from public.recommendation")).rows,
    before,
  );
  assert.equal((await db.query("select count(*)::int as n from public.saved_places")).rows[0].n, 1);
  assert.equal((await db.query("select count(*)::int as n from public.form")).rows[0].n, 0);
  assert.equal(
    (await db.query("select count(*)::int as n from public.ai_token_quota")).rows[0].n,
    0,
  );
});

test("matching names/payloads in different categories, positions and generations stay separate", async (t) => {
  const db = await database(t);
  const repeated = structuredClone(output);
  repeated.categories[category] = [place, place];
  repeated.categories.nature_and_scenery = [place];
  const first = await generation(db, owner, repeated);
  const second = await generation(db, owner, repeated);
  await role(db);
  const saved = [
    await save(db, first.id),
    await save(db, first.id, place, category, 1),
    await save(db, first.id, place, "nature_and_scenery"),
    await save(db, second.id),
  ];
  assert.equal(new Set(saved.map((row) => row.id)).size, 4);
  await db.query("select public.delete_my_saved_place($1)", [saved[0].id]);
  assert.equal((await db.query("select count(*)::int as n from public.saved_places")).rows[0].n, 3);
});

test("owner isolation, exact source payload and canonical countries are enforced", async (t) => {
  const db = await database(t);
  const source = await generation(db);
  const other = await generation(db, stranger);
  await role(db);
  await assert.rejects(save(db, other.id), { code: "WF002" });
  await assert.rejects(save(db, source.id, { ...place, description: "Forged" }), { code: "22023" });
  await assert.rejects(save(db, source.id, place, category, 999), { code: "22023" });
  await assert.rejects(save(db, source.id, place, "invented"), { code: "22023" });
  await assert.rejects(save(db, source.id, place, category, 0, "Invented"), { code: "23503" });
  const saved = await save(db, source.id);
  await role(db, stranger);
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, []);
  assert.equal(
    (await db.query("select public.delete_my_saved_place($1) as removed", [saved.id])).rows[0]
      .removed,
    false,
  );
  await role(db, "");
  await assert.rejects(save(db, source.id), { code: "42501" });
});

test("saved copies and idempotent retries survive source eviction", async (t) => {
  const db = await database(t);
  const source = await generation(db);
  await role(db);
  const saved = await save(db, source.id);
  for (let index = 0; index < 3; index++) await generation(db);
  await role(db);
  assert.equal(
    (await db.query("select public.load_my_recommendation($1) as result", [source.id])).rows[0]
      .result,
    null,
  );
  assert.deepEqual(await save(db, source.id), saved);
  await assert.rejects(
    save(db, source.id, output.categories.food_and_drinks[0], "food_and_drinks"),
    { code: "WF002" },
  );
  assert.deepEqual(
    (await db.query("select place from public.saved_places where id=$1", [saved.id])).rows[0].place,
    place,
  );
});

test("database uniqueness and complete provenance protect against alternate callers", async (t) => {
  const db = await database(t);
  const source = await generation(db);
  await role(db);
  const saved = await save(db, source.id);
  await db.exec("reset role");
  await assert.rejects(
    db.query("update public.saved_places set source_category=null where id=$1", [saved.id]),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "insert into public.saved_places(user_id,country,place,source_generation_id,source_category,source_index) values ($1,'Japan',$2::jsonb,$3,$4,0)",
      [owner, JSON.stringify(place), source.id, category],
    ),
    { code: "23505" },
  );
  await db.exec("set role service_role");
  await assert.rejects(save(db, source.id), { code: "42501" });
});
