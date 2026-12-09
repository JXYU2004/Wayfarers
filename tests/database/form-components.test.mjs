import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  bootstrap,
  migrations,
  owner,
  stranger,
  questionnaire,
  detailTables,
  tables,
} from "./support/form-database.mjs";

async function database() {
  const db = new PGlite();
  try {
    await db.exec(bootstrap);
    for (const sql of migrations) await db.exec(sql);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

async function asRole(db, role, user, sql, args = []) {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
    const result = await db.query(sql, args);
    await db.exec("commit");
    return result.rows;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}
const save = async (db, answers = questionnaire(), user = owner) =>
  (
    await asRole(
      db,
      "authenticated",
      user,
      "select * from public.insert_or_update_form($1::jsonb)",
      [JSON.stringify(answers)],
    )
  )[0];
const update = async (db, component, value, user = owner, role = "authenticated") =>
  (
    await asRole(db, role, user, "select * from public.update_form_component($1, $2::jsonb)", [
      component,
      JSON.stringify(value),
    ])
  )[0];

async function details(db, user = owner) {
  const result = {};
  for (const table of detailTables) {
    result[table] = (
      await db.query(
        `select to_jsonb(t) - 'form_id' as row from public.${table} t
      join public.form f using (form_id) where f.user_id=$1 order by to_jsonb(t)::text`,
        [user],
      )
    ).rows;
  }
  return result;
}
async function snapshot(db) {
  const result = {};
  for (const table of [
    ...tables.map((t) => `public.${t}`),
    "auth.users",
    "wayfarers_legacy.trip_profiles",
  ]) {
    result[table] = (
      await db.query(`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`)
    ).rows;
  }
  return result;
}

test("all component paths and enum options match full-save mappings while preserving identity and unrelated rows", async (t) => {
  const db = await database();
  const oracle = await database();
  try {
    await db.exec("alter sequence public.form_form_id_seq restart with 9007199254740993");
    const first = await save(db);
    const other = await save(db, questionnaire(), stranger);
    const otherDetails = await details(db, stranger);
    const users = (await db.query("select to_jsonb(u) as row from auth.users u order by id")).rows;
    // Any attempt to implement this by replacing Form or scalar child rows fails.
    await db.exec(`create function pg_temp.reject_replacement() returns trigger language plpgsql as $$
      begin raise exception 'Selective updates must not replace these rows'; end; $$;`);
    for (const table of ["form", "interest", "trip", "travel_style", "practical_preference"]) {
      await db.exec(`create trigger reject_replacement before insert or delete on public.${table}
        for each row execute function pg_temp.reject_replacement()`);
    }
    const retainedLink = (
      await db.query(
        "select ctid::text from public.destination where form_id=$1 and country='Italy'",
        [first.form_id],
      )
    ).rows;
    let expected = questionnaire();
    const options = {
      companions: ["partner", "friends", "family", "other"],
      transport: ["public", "car", "combination", "undecided"],
      pace: ["relaxed", "balanced", "packed"],
      adventureLevel: ["easy", "moderate", "adventurous"],
      touristPreference: ["iconic", "local", "mixture"],
      dailySchedule: ["early", "flexible", "late"],
      freeTime: ["structured", "some", "spontaneous"],
      budget: ["budget", "midrange", "premium", "luxury", "undecided"],
      accommodation: ["hostels", "hotels", "resorts", "flexible"],
      dailyTravelTime: ["under1", "1to2", "2to3", "3to5", "flexible"],
      walking: ["minimal", "moderate", "extensive"],
    };
    const changes = [
      ["tripName", "Updated holiday"],
      ["destinations", ["Italy", "France"]],
      ["departureDate", "2027-04-04"],
      ["returnDate", "2027-04-12"],
      ...Object.entries(options).flatMap(([key, values]) => values.map((v) => [key, v])),
      ["travellers", 2],
      ["startingLocation", "New start"],
      ["endingLocation", "New end"],
      ["styleNotes", "Different style notes"],
      ["visitedPlaces", ""],
      ["avoidActivities", "Different exclusions"],
      ["additionalInstructions", "Different instructions"],
      ["interests", Object.fromEntries(Object.keys(expected.interests).map((k) => [k, 5]))],
      ...Object.keys(expected.interests).map((key, i) => [`interests.${key}`, i]),
      ["topInterests", ["adventure", "shopping", "hiddenGems"]],
      ["destinations", ["France", "Italy"]],
      ["travellers", 1],
      ["companions", "solo"],
    ];
    for (const [component, value] of changes) {
      await t.test(`${component}=${JSON.stringify(value)}`, async () => {
        const path = component.split(".");
        expected =
          path.length === 1
            ? { ...expected, [component]: value }
            : { ...expected, interests: { ...expected.interests, [path[1]]: value } };
        const saved = await update(db, component, value);
        assert.equal(saved.form_id, first.form_id);
        assert.equal(saved.user_id, owner);
        assert.equal(saved.created_at.getTime(), first.created_at.getTime());
        assert.deepEqual(saved.json, expected);
        assert.equal(
          (
            await db.query(
              "select updated_at > created_at as advanced from public.form where user_id=$1",
              [owner],
            )
          ).rows[0].advanced,
          true,
        );
        await save(oracle, expected);
        assert.deepEqual(await details(db), await details(oracle));
        assert.deepEqual(await details(db, stranger), otherDetails);
        assert.deepEqual(
          (await db.query("select json from public.form where user_id=$1", [stranger])).rows[0]
            .json,
          other.json,
        );
      });
    }
    assert.deepEqual(
      (
        await db.query(
          "select ctid::text from public.destination where form_id=$1 and country='Italy'",
          [first.form_id],
        )
      ).rows,
      retainedLink,
    );
    assert.equal((await db.query("select count(*)::int n from public.country")).rows[0].n, 249);
    assert.deepEqual(
      (await db.query("select to_jsonb(u) as row from auth.users u order by id")).rows,
      users,
    );
    for (const table of ["form", "interest", "trip", "travel_style", "practical_preference"]) {
      await db.exec(`drop trigger reject_replacement on public.${table}`);
    }
    const replacement = await save(db);
    assert.notEqual(replacement.form_id, first.form_id);
    assert.equal(
      replacement.created_at.getTime(),
      replacement.updated_at.getTime(),
      "insert defaults remain unchanged",
    );
  } finally {
    await db.close();
    await oracle.close();
  }
});

test("invalid paths, values and dependent fields roll back the complete saved state", async (t) => {
  const db = await database();
  try {
    await save(db);
    const before = await snapshot(db);
    const invalid = [
      ["tripName", ""],
      ["tripName", " \t\n"],
      ["tripName", null],
      ["tripName", 12],
      ["destinations", ["Unknown country"]],
      [null, "x"],
      ["", "x"],
      ["user_id", stranger],
      ["form_id", "1"],
      ["created_at", "2000-01-01"],
      ["updated_at", "2000-01-01"],
      ["json", {}],
      ["interests.unknown", 1],
      ["interests.nature.extra", 1],
      ["destinations.0", "Other"],
      ["interests.__proto__", 1],
      ["walking'; delete from auth.users; --", "minimal"],
      ["walking", null],
      ["walking", 1],
      ["walking", "unknown"],
      ["transport", "Public transport"],
      ["destinations", []],
      ["destinations", null],
      ["destinations", {}],
      ["destinations", ["Japan", "Japan"]],
      ["destinations", [" "]],
      ["destinations", ["\t\r\n"]],
      ["destinations", ["x".repeat(121)]],
      ["destinations", [1]],
      ["destinations", [null]],
      ["destinations", Array.from({ length: 11 }, (_, i) => `${i}`)],
      ["travellers", "1"],
      ["travellers", 0],
      ["travellers", 51],
      ["travellers", 1.5],
      ["travellers", 2],
      ["departureDate", "2027-04-10"],
      ["returnDate", "2027-04-02"],
      ["returnDate", "2027-04-03"],
      ["departureDate", "2027-02-30"],
      ["departureDate", "2027-4-03"],
      ["departureDate", "infinity"],
      ["startingLocation", " "],
      ["endingLocation", "\t\n"],
      ["endingLocation", "x".repeat(121)],
      ["styleNotes", "x".repeat(2001)],
      ["visitedPlaces", {}],
      ["additionalInstructions", null],
      ["topInterests", ["nature", "nature", "food"]],
      ["topInterests", ["nature", "food"]],
      ["topInterests", ["nature", "food", "unknown"]],
      ["topInterests", ["nature", "food", null]],
      ["interests", []],
      ["interests", { nature: 5 }],
      ["interests", { ...questionnaire().interests, unknown: 1 }],
      ["interests", { ...questionnaire().interests, nature: null }],
      ["interests", { ...questionnaire().interests, nature: undefined, unknown: 1 }],
      ["interests.nature", "8"],
      ["interests.nature", -1],
      ["interests.nature", 11],
      ["interests.nature", 2.5],
    ];
    for (const [component, value] of invalid) {
      await t.test(`reject ${component}=${JSON.stringify(value).slice(0, 90)}`, async () => {
        await assert.rejects(update(db, component, value));
        assert.deepEqual(await snapshot(db), before);
      });
    }
    await assert.rejects(
      asRole(
        db,
        "authenticated",
        owner,
        "select * from public.update_form_component('walking', null)",
      ),
      { code: "22023" },
    );
    // A late relational failure must undo both Form JSON/timestamp and new Locations.
    await db.exec(`create function pg_temp.fail_destination() returns trigger language plpgsql as $$
      begin raise exception 'Simulated late destination failure'; end; $$;
      create trigger fail_destination before insert on public.destination for each row execute function pg_temp.fail_destination();`);
    await assert.rejects(update(db, "destinations", ["France"]), /Simulated late/);
    assert.deepEqual(await snapshot(db), before);
    await db.exec("drop trigger fail_destination on public.destination");
    // Missing affected records must not silently leave JSON and relations inconsistent.
    await db.exec("delete from public.practical_preference");
    const incomplete = await snapshot(db);
    await assert.rejects(update(db, "walking", "minimal"), { code: "P0002" });
    assert.deepEqual(await snapshot(db), incomplete);
  } finally {
    await db.close();
  }
});

test("selective updates retain function-only permissions and enforce authenticated current ownership", async () => {
  const db = await database();
  try {
    await assert.rejects(update(db, "walking", "minimal"), { code: "P0002" });
    await save(db);
    const before = await snapshot(db);
    for (const [role, user] of [
      ["anon", owner],
      ["service_role", owner],
      ["authenticated", null],
    ]) {
      await assert.rejects(update(db, "walking", "minimal", user, role), { code: "42501" });
    }
    await assert.rejects(update(db, "walking", "minimal", stranger), { code: "P0002" });
    assert.deepEqual(await snapshot(db), before);
    await save(db, questionnaire(), stranger);
    const changed = await update(db, "walking", "minimal", stranger);
    assert.equal(changed.user_id, stranger);
    assert.deepEqual(
      (await db.query("select json from public.form where user_id=$1", [owner])).rows[0].json,
      questionnaire(),
    );
    for (const role of ["anon", "authenticated", "service_role"]) {
      await assert.rejects(
        asRole(
          db,
          role,
          owner,
          "select wayfarers_private.form_component_value('walking', '\"minimal\"'::jsonb)",
        ),
        { code: "42501" },
      );
      await assert.rejects(
        asRole(db, role, owner, "select wayfarers_private.set_form_updated_at()"),
        { code: "42501" },
      );
      await assert.rejects(asRole(db, role, owner, "update public.form set json='{}'"), {
        code: "42501",
      });
      await assert.rejects(
        asRole(
          db,
          role,
          owner,
          "update public.practical_preference set walking_preference='Minimal walking'",
        ),
        { code: "42501" },
      );
    }
    const funcs = (
      await db.query(`select proname, prosecdef, proconfig from pg_proc where oid in
      ('public.update_form_component(text,jsonb)'::regprocedure,
       'wayfarers_private.form_component_value(text,jsonb)'::regprocedure,
       'wayfarers_private.set_form_updated_at()'::regprocedure) order by proname`)
    ).rows;
    assert.deepEqual(
      funcs.map((r) => [r.proname, r.prosecdef]),
      [
        ["form_component_value", false],
        ["set_form_updated_at", false],
        ["update_form_component", true],
      ],
    );
    for (const f of funcs) assert.ok(f.proconfig.includes("search_path=pg_catalog, pg_temp"));
  } finally {
    await db.close();
  }
});

test("temporary objects cannot shadow types or relations on the first selective update", async () => {
  const db = await database();
  try {
    await save(db);
    await db.exec(`create temporary table form(user_id uuid, json jsonb);
      create temporary table interest(score int);
      create domain pg_temp.uuid as pg_catalog.uuid check(false);
      create domain pg_temp.text as pg_catalog.text check(false);
      create domain pg_temp.jsonb as pg_catalog.jsonb check(false);
      create domain pg_temp.numeric as pg_catalog.numeric check(false);
      set search_path=pg_temp,public;`);
    const result = (
      await asRole(
        db,
        "authenticated",
        owner,
        "select * from public.update_form_component('interests.hiddenGems'::pg_catalog.text, '10'::pg_catalog.jsonb)",
        [],
      )
    )[0];
    assert.equal(result.json.interests.hiddenGems, 10);
    assert.equal((await db.query("select count(*)::int n from pg_temp.form")).rows[0].n, 0);
  } finally {
    await db.close();
  }
});

test("the local pgAdmin component example previews as authenticated and rolls back all changes", async () => {
  const db = await database();
  try {
    await save(db);
    await db.query("delete from auth.users where id=$1", [stranger]);
    const before = await snapshot(db);
    const script = await readFile(
      new URL("../manual-testing/update-form-component.sql", import.meta.url),
      "utf8",
    );
    const results = await db.exec(script);
    const preview = results.find((r) => r.rows[0]?.form_id);
    assert.equal(preview.rows[0].user_id, owner);
    assert.equal(preview.rows[0].json.interests.hiddenGems, 10);
    assert.deepEqual(await snapshot(db), before);
    await db.query("insert into auth.users(id) values ($1)", [stranger]);
    const multiple = await snapshot(db);
    await assert.rejects(db.exec(script), /exactly one local Auth account/);
    await db.exec("rollback");
    assert.deepEqual(await snapshot(db), multiple);
  } finally {
    await db.close();
  }
});
