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

function comparisonSnapshot(overrides = {}) {
  const { tripName, departureDate, returnDate, destinations, interests } = questionnaire();
  return { tripName, departureDate, returnDate, destinations, interests, ...overrides };
}

async function saveRecommendation(
  db,
  snapshot = comparisonSnapshot(),
  response = example,
  userId = owner,
) {
  return (
    await db.query("select public.save_recommendation($1, $2::jsonb, $3::jsonb) as result", [
      userId,
      JSON.stringify(snapshot),
      JSON.stringify(response),
    ])
  ).rows[0].result;
}

test("owner bookmark functions save independent copies and unbookmark only the caller's rows", async (t) => {
  const db = await database(t);
  const source = await insertRecommendation(db);
  const place = source.culture_and_heritage[0];
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  const saved = (
    await db.query("select public.save_my_place('Japan', $1::jsonb) as result", [
      JSON.stringify(place),
    ])
  ).rows[0].result;
  assert.equal(saved.user_id, owner);
  assert.equal(saved.country, "Japan");
  assert.deepEqual(saved.place, place);
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, [saved]);
  // Saving a bookmark does not count as viewing its source recommendation.
  assert.deepEqual((await db.query("select * from public.recommendation")).rows, [source]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [stranger]);
  assert.equal(
    (await db.query("select public.delete_my_saved_place($1) as removed", [saved.id])).rows[0]
      .removed,
    false,
  );
  const other = (
    await db.query("select public.save_my_place('Japan', $1::jsonb) as result", [
      JSON.stringify(place),
    ])
  ).rows[0].result;
  assert.equal(other.user_id, stranger);
  assert.notEqual(other.id, saved.id);
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, [other]);
  await db.exec("reset role");
  for (let i = 0; i < 3; i++) await insertRecommendation(db);
  assert.equal(
    (await db.query("select * from public.recommendation where id = $1", [source.id])).rows.length,
    0,
  );
  assert.deepEqual(
    (await db.query("select * from public.saved_places where id = $1", [saved.id])).rows,
    [saved],
  );
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  assert.equal(
    (await db.query("select public.delete_my_saved_place($1) as removed", [saved.id])).rows[0]
      .removed,
    true,
  );
  assert.equal(
    (await db.query("select public.delete_my_saved_place($1) as removed", [saved.id])).rows[0]
      .removed,
    false,
  );
  assert.equal(
    (await db.query("select public.delete_my_saved_place($1) as removed", [unknownUser])).rows[0]
      .removed,
    false,
  );
  assert.equal(
    (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
    3,
  );
  await db.exec("reset role");
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, [other]);
});

test("bookmark writers require an authenticated owner and reject invalid country or place JSON", async (t) => {
  const db = await database(t);
  const place = example.categories.culture_and_heritage[0];
  const save = (country = "Japan", value = place) =>
    db.query("select public.save_my_place($1, $2::jsonb)", [country, JSON.stringify(value)]);
  for (const role of ["anon", "service_role"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(save(), { code: "42501" });
    await assert.rejects(db.query("select public.delete_my_saved_place($1)", [unknownUser]), {
      code: "42501",
    });
    await db.exec("reset role");
  }
  await db.exec("set role authenticated");
  await assert.rejects(save(), { code: "42501" });
  await assert.rejects(db.query("select public.delete_my_saved_place($1)", [unknownUser]), {
    code: "42501",
  });
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  for (const invalid of [
    null,
    [],
    {},
    { ...place, user_id: stranger },
    { ...place, tags: [1] },
    { ...place, description: " " },
  ])
    await assert.rejects(save("Japan", invalid), { code: "22023" });
  await assert.rejects(save("Invented"), { code: "23503" });
  await assert.rejects(save(null), { code: "23502" });
  await assert.rejects(
    db.query("select wayfarers_private.validate_recommendation_place($1::jsonb)", [
      JSON.stringify(place),
    ]),
    { code: "42501" },
  );
  assert.equal((await db.query("select count(*)::int as n from public.saved_places")).rows[0].n, 0);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [unknownUser]);
  await assert.rejects(save(), { code: "23503" });
});

test("trusted save and owner load preserve the agreed snapshot and all four evaluated AI outputs", async (t) => {
  const db = await database(t);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [stranger]);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(saveRecommendation(db), { code: "42501" });
    await db.exec("reset role");
  }
  const snapshot = comparisonSnapshot();
  for (const profile of ["baseline", "japan-adventure", "kyoto-relaxed", "singapore"]) {
    const output = JSON.parse(
      await readFile(
        new URL(`../../docs/stage-2/results/2026-12-07-optimised/${profile}.json`, import.meta.url),
        "utf8",
      ),
    );
    await db.exec("set role service_role");
    const saved = await saveRecommendation(db, snapshot, output);
    assert.equal(saved.user_id, owner); // Explicit trusted owner wins over unrelated caller claims.
    assert.equal(saved.trip_name, snapshot.tripName);
    assert.deepEqual(saved.destinations, snapshot.destinations);
    assert.equal(saved.departure_date, snapshot.departureDate);
    assert.equal(saved.return_date, snapshot.returnDate);
    assert.equal(saved.snapshot_version, 1);
    for (const [key, value] of Object.entries(snapshot.interests))
      assert.equal(saved[key === "hiddenGems" ? "hidden_gems_score" : `${key}_score`], value);
    for (const category of categories)
      assert.deepEqual(saved[category], output.categories[category]);
    await assert.rejects(db.exec("select * from public.recommendation"), { code: "42501" });
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
    const loaded = (
      await db.query("select public.load_my_recommendation($1) as result", [saved.id])
    ).rows[0].result;
    assert.deepEqual({ ...loaded, last_accessed_at: saved.last_accessed_at }, saved);
    await db.exec("reset role");
  }
  assert.equal(
    (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
    3,
  );
});

test("trusted saves reject incomplete or malformed results without evicting retained sets", async (t) => {
  const db = await database(t);
  for (let i = 0; i < 3; i++) await saveRecommendation(db);
  const before = (await db.query("select * from public.recommendation order by id")).rows;
  const withPlace = (place) => ({
    categories: { ...example.categories, culture_and_heritage: [place] },
  });
  const place = example.categories.culture_and_heritage[0];
  const missingCategory = structuredClone(example);
  delete missingCategory.categories.nature_and_scenery;
  const missingField = { ...place };
  delete missingField.personalised_reason;
  await db.exec("set role service_role");
  for (const invalid of [
    null,
    {},
    { status: "pending" },
    missingCategory,
    { ...example, metadata: {} },
    { categories: { ...example.categories, extra: [] } },
    withPlace(null),
    withPlace(missingField),
    withPlace({ ...place, extra: true }),
    withPlace({ ...place, place_name: " \t\n" }),
    withPlace({ ...place, description: 1 }),
    withPlace({ ...place, tags: "History" }),
    withPlace({ ...place, tags: [null] }),
    withPlace({ ...place, tags: [" "] }),
  ])
    await assert.rejects(saveRecommendation(db, comparisonSnapshot(), invalid), { code: "22023" });
  for (const invalid of [
    null,
    {},
    comparisonSnapshot({ departureDate: "tomorrow" }),
    comparisonSnapshot({ tripName: 123 }),
    comparisonSnapshot({ user_id: stranger }),
    comparisonSnapshot({ snapshot_version: 2 }),
    comparisonSnapshot({ destinations: [1] }),
    comparisonSnapshot({ interests: {} }),
    comparisonSnapshot({ interests: { ...questionnaire().interests, nature: "5" } }),
    comparisonSnapshot({ interests: { ...questionnaire().interests, nature: 1.5 } }),
    comparisonSnapshot({ interests: { ...questionnaire().interests, nature: 11 } }),
  ])
    await assert.rejects(saveRecommendation(db, invalid), { code: "22023" });
  await assert.rejects(saveRecommendation(db, comparisonSnapshot({ destinations: ["Invented"] })), {
    code: "23503",
  });
  await assert.rejects(
    saveRecommendation(db, comparisonSnapshot({ destinations: ["Japan", "Japan"] })),
    { code: "23514" },
  );
  await assert.rejects(saveRecommendation(db, comparisonSnapshot(), example, unknownUser), {
    code: "23503",
  });
  await assert.rejects(saveRecommendation(db, comparisonSnapshot(), example, null), {
    code: "22023",
  });
  await db.exec("reset role");
  assert.deepEqual(
    (await db.query("select * from public.recommendation order by id")).rows,
    before,
  );
});

test("stores comparison columns and retrieves a category without losing place data or order", async (t) => {
  const db = await database(t);
  const places = [
    example.categories.culture_and_heritage[0],
    example.categories.food_and_drinks[0],
  ];
  const row = await insertRecommendation(db, {
    culture_and_heritage: places,
    nature_and_scenery: [],
    created_at: "1900-01-01Z",
    last_accessed_at: "2999-01-01Z",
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
  assert.equal(row.snapshot_version, 1);
  assert.deepEqual(row.last_accessed_at, row.created_at);
  assert.notEqual(new Date(row.created_at).getUTCFullYear(), 1900);
  // Identical inputs can have separate generation identities.
  const next = await insertRecommendation(db);
  assert.notEqual(row.id, next.id);
});

test("recommendations have stable UUIDs with a three-set LRU cap; bookmark keys and indexes are unchanged", async (t) => {
  const db = await database(t);
  const first = await insertRecommendation(db);
  const second = await insertRecommendation(db);
  const other = await insertRecommendation(db, { user_id: stranger });
  const third = await insertRecommendation(db);
  const fourth = await insertRecommendation(db);
  assert.equal(new Set([first, second, other, third, fourth].map((row) => row.id)).size, 5);
  assert.match(fourth.id, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(
    (
      await db.query(
        "select id from public.recommendation where user_id = $1 order by created_at, id",
        [owner],
      )
    ).rows.map((row) => row.id),
    [second.id, third.id, fourth.id],
  );
  assert.equal(
    (await db.query("select * from public.recommendation where user_id = $1", [stranger])).rows
      .length,
    1,
  );
  // Generation identity is globally unique, even across different owners.
  await assert.rejects(insertRecommendation(db, { id: other.id }), { code: "23505" });
  assert.equal(
    (
      await db.query("select count(*)::int as n from public.recommendation where user_id = $1", [
        owner,
      ])
    ).rows[0].n,
    3,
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
    [
      "recommendation_pkey",
      "recommendation_user_idx",
      "saved_places_pkey",
      "saved_places_user_country_idx",
    ],
  );
  assert.match(indexes[0].indexdef, /UNIQUE INDEX.*\(id\)/);
  assert.match(indexes[1].indexdef, /\(user_id\)/);
  assert.match(indexes[2].indexdef, /UNIQUE INDEX.*\(id\)/);
  assert.match(indexes[3].indexdef, /\(user_id, country\)/);
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from pg_trigger where tgrelid = 'public.saved_places'::regclass and not tgisinternal",
      )
    ).rows[0].n,
    0,
  );
});

test("chosen owner loads refresh LRU access; inspection and unauthorized or missing loads do not", async (t) => {
  const db = await database(t);
  const first = await insertRecommendation(db);
  const second = await insertRecommendation(db);
  const third = await insertRecommendation(db);
  const other = await insertRecommendation(db, { user_id: stranger });
  const saved = await bookmark(db);
  await db.exec("insert into public.ai_token_quota(user_id) values ('" + owner + "')");
  const quota = (await db.query("select * from public.ai_token_quota")).rows;
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  const inspected = (await db.query("select * from public.recommendation order by created_at, id"))
    .rows;
  assert.deepEqual(inspected, [first, second, third]);
  const loaded = await db.query("select public.load_my_recommendation($1) as result", [first.id]);
  assert.equal(loaded.rows[0].result.id, first.id);
  for (const id of [other.id, unknownUser])
    assert.equal(
      (await db.query("select public.load_my_recommendation($1) as result", [id])).rows[0].result,
      null,
    );
  const afterLoad = (
    await db.query("select * from public.recommendation where id = $1", [first.id])
  ).rows[0];
  assert.deepEqual({ ...afterLoad, last_accessed_at: first.last_accessed_at }, first);
  assert.equal(
    (
      await db.query(
        "select last_accessed_at > created_at as touched from public.recommendation where id = $1",
        [first.id],
      )
    ).rows[0].touched,
    true,
  );
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await assert.rejects(db.query("select public.load_my_recommendation($1)", [first.id]), {
    code: "42501",
  });
  await db.exec("set role anon");
  await assert.rejects(db.query("select public.load_my_recommendation($1)", [first.id]), {
    code: "42501",
  });
  await db.exec("reset role");
  const fourth = await insertRecommendation(db);
  const retained = (
    await db.query("select id from public.recommendation where user_id = $1", [owner])
  ).rows.map((row) => row.id);
  assert.deepEqual(new Set(retained), new Set([first.id, third.id, fourth.id]));
  assert.deepEqual(
    (await db.query("select * from public.recommendation where user_id = $1", [stranger])).rows,
    [other],
  );
  assert.deepEqual((await db.query("select * from public.saved_places")).rows, [saved]);
  assert.deepEqual((await db.query("select * from public.ai_token_quota")).rows, quota);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  assert.equal(
    (await db.query("select public.load_my_recommendation($1) as result", [second.id])).rows[0]
      .result,
    null,
  );
});

test("failed saves roll back eviction and snapshots cannot be modified", async (t) => {
  const db = await database(t);
  for (let i = 0; i < 3; i++) await insertRecommendation(db);
  const before = (await db.query("select * from public.recommendation order by id")).rows;
  await assert.rejects(insertRecommendation(db, { culture_and_heritage: {} }), { code: "23514" });
  await db.exec("begin");
  await insertRecommendation(db);
  await assert.rejects(db.exec("select 1 / 0"), { code: "22012" });
  await db.exec("rollback");
  assert.deepEqual(
    (await db.query("select * from public.recommendation order by id")).rows,
    before,
  );
  for (const assignment of [
    "trip_name = 'Changed'",
    "nature_score = 0",
    "created_at = clock_timestamp()",
    "destinations = ARRAY['France']",
    "snapshot_version = 2",
    "culture_and_heritage = '[]'::jsonb",
    "id = gen_random_uuid()",
    "user_id = '" + stranger + "'",
  ])
    await assert.rejects(db.exec(`update public.recommendation set ${assignment}`), {
      code: "22023",
    });
  assert.deepEqual(
    (await db.query("select * from public.recommendation order by id")).rows,
    before,
  );
});

test("equal access timestamps use creation time then generation ID for deterministic eviction", async (t) => {
  const db = await database(t);
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000003",
  ];
  for (const id of ids) await insertRecommendation(db, { id });
  // Administrator-only fixture setup forces timestamps equal to exercise both tie-breakers.
  await db.exec(`alter table public.recommendation disable trigger preserve_recommendation_snapshot;
    update public.recommendation set last_accessed_at = '2026-01-01Z', created_at = '2026-01-01Z';
    alter table public.recommendation enable trigger preserve_recommendation_snapshot;`);
  await insertRecommendation(db);
  assert.equal(
    (await db.query("select * from public.recommendation where id = $1", [ids[0]])).rows.length,
    0,
  );
  assert.equal(
    (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
    3,
  );
  // With access times tied but creation times different, creation precedes UUID order.
  await db.exec(`alter table public.recommendation disable trigger preserve_recommendation_snapshot;
    update public.recommendation set last_accessed_at = '2026-01-01Z',
      created_at = case id when '${ids[1]}'::uuid then '2026-01-03Z'::timestamptz
        when '${ids[2]}'::uuid then '2026-01-02Z'::timestamptz else '2026-01-04Z'::timestamptz end;
    alter table public.recommendation enable trigger preserve_recommendation_snapshot;`);
  await insertRecommendation(db);
  assert.equal(
    (await db.query("select * from public.recommendation where id = $1", [ids[2]])).rows.length,
    0,
  );
  assert.equal(
    (await db.query("select * from public.recommendation where id = $1", [ids[1]])).rows.length,
    1,
  );
});

test("unsupported isolation levels cannot silently bypass the LRU locking contract", async (t) => {
  const db = await database(t);
  const saved = await saveRecommendation(db);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  for (const isolation of ["repeatable read", "serializable"]) {
    await db.exec(`begin isolation level ${isolation}`);
    await assert.rejects(saveRecommendation(db), { code: "25001" });
    await db.exec("rollback");
    await db.exec(`begin isolation level ${isolation}`);
    await assert.rejects(db.query("select public.load_my_recommendation($1)", [saved.id]), {
      code: "25001",
    });
    await db.exec("rollback");
  }
  assert.equal(
    (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
    1,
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
    { snapshot_version: 0 },
    { snapshot_version: 2 },
    ...scores.flatMap((key) => [{ [key]: -1 }, { [key]: 11 }]),
    ...categories.flatMap((key) => [{ [key]: {} }, { [key]: null }]),
  ])
    await assert.rejects(insertRecommendation(db, override), { code: "23514" });
  await assert.rejects(insertRecommendation(db, { trip_name: null }), { code: "23502" });
  await assert.rejects(insertRecommendation(db, { user_id: unknownUser }), { code: "23503" });
  await assert.rejects(insertRecommendation(db, { destinations: ["Invented"] }), { code: "23503" });
  await assert.rejects(insertRecommendation(db, { destinations: [" \t"] }), { code: "23503" });
  await assert.rejects(insertRecommendation(db, { destinations: ["Japan", "Japan"] }), {
    code: "23514",
  });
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
