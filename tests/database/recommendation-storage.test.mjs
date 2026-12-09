import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, stranger, questionnaire } from "./support/form-database.mjs";

const additions = await Promise.all(
  ["20261209000000_ai_token_quota.sql", "20261209010000_recommendation_storage.sql"].map((name) =>
    readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"),
  ),
);
const example = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
const categories = Object.keys(example.categories);
const scores = [
  "nature",
  "adventure",
  "culture",
  "food",
  "shopping",
  "photography",
  "relaxation",
  "hidden_gems",
].map((key) => `${key}_score`);
const unknownUser = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + [...migrations, ...additions].join("\n"));
  return db;
}

async function insertRecommendation(db, overrides = {}) {
  const row = {
    user_id: owner,
    trip_name: "Spring holiday",
    departure_date: "2027-04-03",
    return_date: "2027-04-10",
    destinations: ["Japan", "Italy"],
    ...Object.fromEntries(scores.map((key) => [key, 8])),
    ...example.categories,
    ...overrides,
  };
  const columns = Object.keys(row);
  return (
    await db.query(
      `insert into public.recommendation (${columns.join(", ")})
     values (${columns.map((key, i) => `$${i + 1}${categories.includes(key) ? "::jsonb" : ""}`).join(", ")})
     returning *`,
      columns.map((key) => (categories.includes(key) ? JSON.stringify(row[key]) : row[key])),
    )
  ).rows[0];
}

async function bookmark(
  db,
  userId = owner,
  country = "Japan",
  place = example.categories.culture_and_heritage[0],
) {
  return (
    await db.query(
      "insert into public.saved_places(user_id, country, place) values ($1, $2, $3::jsonb) returning *",
      [userId, country, JSON.stringify(place)],
    )
  ).rows[0];
}

test("stores comparison columns and retrieves a category without losing place data or order", async (t) => {
  const db = await database(t);
  const places = [
    example.categories.culture_and_heritage[0],
    example.categories.food_and_drinks[0],
  ];
  const row = await insertRecommendation(db, {
    culture_and_heritage: places,
    nature_and_scenery: [],
  });
  assert.ok(row.id);
  assert.ok(row.created_at);
  assert.deepEqual(row.destinations, ["Japan", "Italy"]);
  assert.equal(row.trip_name, "Spring holiday");
  for (const key of scores) assert.equal(row[key], 8);
  const category = await db.query(
    "select culture_and_heritage, nature_and_scenery from public.recommendation where user_id = $1 and id = $2",
    [owner, row.id],
  );
  assert.deepEqual(category.rows, [{ culture_and_heritage: places, nature_and_scenery: [] }]);
  // Identical inputs can occupy separate slots within the three-set limit.
  const next = await insertRecommendation(db);
  assert.notEqual(row.id, next.id);
});

test("recommendations reuse per-user slots while bookmarks use UUID keys and a user-country index", async (t) => {
  const db = await database(t);
  const first = await insertRecommendation(db);
  const second = await insertRecommendation(db);
  const other = await insertRecommendation(db, { user_id: stranger });
  assert.deepEqual([first.id, second.id, other.id].map(String), ["1", "2", "1"]);
  assert.equal(String((await insertRecommendation(db)).id), "3");
  await assert.rejects(insertRecommendation(db), { code: "23514" });
  for (const id of [0, 4])
    await assert.rejects(insertRecommendation(db, { id }), { code: "23514" });
  await assert.rejects(insertRecommendation(db, { id: 1 }), { code: "23505" });
  await db.query("delete from public.recommendation where user_id = $1 and id = 2", [owner]);
  assert.equal(String((await insertRecommendation(db)).id), "2");
  assert.equal(
    (await db.query("select * from public.recommendation where user_id = $1", [stranger])).rows
      .length,
    1,
  );

  const saved = [await bookmark(db), await bookmark(db), await bookmark(db, stranger)];
  for (const row of saved)
    assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(new Set(saved.map((row) => row.id)).size, saved.length);
  await db.query("delete from public.saved_places where id = $1", [saved[0].id]);
  assert.notEqual((await bookmark(db)).id, saved[0].id);
  // A bookmark ID remains unique across owners.
  await assert.rejects(
    db.query(
      "insert into public.saved_places(user_id, id, country, place) values ($1, $2, 'Japan', '{}'::jsonb)",
      [stranger, saved[1].id],
    ),
    { code: "23505" },
  );
  const indexes = (
    await db.query(
      "select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename in ('recommendation', 'saved_places') order by indexname",
    )
  ).rows;
  assert.deepEqual(
    indexes.map((row) => row.indexname),
    ["recommendation_pkey", "saved_places_pkey", "saved_places_user_country_idx"],
  );
  assert.match(indexes[0].indexdef, /UNIQUE INDEX.*\(user_id, id\)/);
  assert.match(indexes[1].indexdef, /UNIQUE INDEX.*\(id\)/);
  assert.match(indexes[2].indexdef, /\(user_id, country\)/);
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from pg_trigger where tgrelid = 'public.saved_places'::regclass and not tgisinternal",
      )
    ).rows[0].n,
    0,
  );
});

test("rejects invalid snapshots, category containers, ownership and saved countries", async (t) => {
  const db = await database(t);
  for (const override of [
    { trip_name: " \t\n" },
    { return_date: "2027-04-03" },
    { return_date: "2027-04-02" },
    { destinations: [] },
    { destinations: [null] },
    { destinations: [""] },
    { destinations: Array(11).fill("Japan") },
    ...scores.flatMap((key) => [{ [key]: -1 }, { [key]: 11 }]),
    ...categories.flatMap((key) => [{ [key]: {} }, { [key]: null }]),
  ])
    await assert.rejects(insertRecommendation(db, override), { code: "23514" });
  await assert.rejects(insertRecommendation(db, { trip_name: null }), { code: "23502" });
  await assert.rejects(insertRecommendation(db, { user_id: unknownUser }), { code: "23503" });
  await assert.rejects(bookmark(db, unknownUser), { code: "23503" });
  await assert.rejects(bookmark(db, owner, "Invented"), { code: "23503" });
  for (const invalid of [[], null, "place"])
    await assert.rejects(bookmark(db, owner, "Japan", invalid), { code: "23514" });
});

test("Stage 1 edits/replacement and recommendation replacement preserve saved snapshots and bookmarks", async (t) => {
  const db = await database(t);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  await db.query("select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(questionnaire()),
  ]);
  const row = await insertRecommendation(db);
  const saved = await bookmark(db);
  await db.query("select * from public.update_form_component('departureDate', $1::jsonb)", [
    JSON.stringify("2027-04-04"),
  ]);
  await db.query("select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(questionnaire({ tripName: "Different trip", destinations: ["France"] })),
  ]);
  assert.deepEqual(
    (
      await db.query("select * from public.recommendation where user_id = $1 and id = $2", [
        owner,
        row.id,
      ])
    ).rows,
    [row],
  );
  await db.query("delete from public.recommendation where user_id = $1 and id = $2", [
    owner,
    row.id,
  ]);
  await insertRecommendation(db, { culture_and_heritage: [] });
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, [saved]);
  await db.query("delete from public.saved_places where user_id = $1 and id = $2", [
    owner,
    saved.id,
  ]);
  assert.equal((await db.query("select * from public.recommendation")).rows.length, 1);
});

test("owner-only reads and denied writes apply to both tables, including anonymous Auth users", async (t) => {
  const db = await database(t);
  await insertRecommendation(db);
  await insertRecommendation(db, { user_id: stranger });
  await bookmark(db);
  await bookmark(db, stranger);
  await db.exec("set role authenticated");
  for (const userId of [owner, stranger]) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
    for (const table of ["recommendation", "saved_places"]) {
      assert.deepEqual((await db.query(`select user_id from public.${table}`)).rows, [
        { user_id: userId },
      ]);
      for (const sql of [
        `insert into public.${table}(user_id) values ('${userId}')`,
        `update public.${table} set user_id = '${unknownUser}'`,
        `delete from public.${table}`,
      ])
        await assert.rejects(db.exec(sql), { code: "42501" });
    }
  }
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  for (const table of ["recommendation", "saved_places"])
    assert.equal((await db.query(`select * from public.${table}`)).rows.length, 0);
  for (const role of ["anon", "service_role"]) {
    await db.exec(`reset role; set role ${role}`);
    for (const table of ["recommendation", "saved_places"])
      await assert.rejects(db.exec(`select * from public.${table}`), { code: "42501" });
  }
});

test("Auth deletion removes only that owner's recommendations and bookmarks", async (t) => {
  const db = await database(t);
  await insertRecommendation(db);
  await insertRecommendation(db, { user_id: stranger });
  await bookmark(db);
  await bookmark(db, stranger);
  await db.query("delete from auth.users where id = $1", [owner]);
  for (const table of ["recommendation", "saved_places"])
    assert.deepEqual((await db.query(`select user_id from public.${table}`)).rows, [
      { user_id: stranger },
    ]);
  assert.equal(
    (await db.query("select * from public.country where country = 'Japan'")).rows.length,
    1,
  );
});
