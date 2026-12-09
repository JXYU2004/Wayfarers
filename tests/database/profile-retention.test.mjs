import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  bootstrap,
  migrations,
  owner,
  stranger,
  questionnaire,
  detailTables,
} from "./support/form-database.mjs";

async function database() {
  const db = new PGlite();
  await db.exec(bootstrap + migrations.join("\n"));
  return db;
}
async function authenticated(db, user, sql, params = []) {
  await db.exec("begin; set local role authenticated");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    const result = await db.query(sql, params);
    await db.exec("commit");
    return result.rows;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}
const save = (db, user = owner) =>
  authenticated(db, user, "select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(questionnaire()),
  ]);
const cleanup = async (db, preview = true, batch = 100) =>
  (
    await db.query("select wayfarers_private.cleanup_anonymous_profiles($1,$2) as result", [
      preview,
      batch,
    ])
  ).rows[0].result;

test("successful loads and replacements record activity without changing answers or their timestamps", async () => {
  const db = await database();
  try {
    await save(db);
    await db.exec("update public.form set last_active_at = now() - interval '91 days'");
    const before = (
      await db.query("select form_id, user_id, json, created_at, updated_at from public.form")
    ).rows;
    const [loaded] = await authenticated(db, owner, "select public.load_my_form() as profile");
    assert.deepEqual(loaded.profile.json, questionnaire());
    assert.deepEqual(
      (await db.query("select form_id, user_id, json, created_at, updated_at from public.form"))
        .rows,
      before,
    );
    assert.equal(
      (
        await db.query(
          "select last_active_at > now() - interval '1 minute' as active from public.form",
        )
      ).rows[0].active,
      true,
    );
    await save(db);
    assert.equal(
      (
        await db.query(
          "select last_active_at > now() - interval '1 minute' as active from public.form",
        )
      ).rows[0].active,
      true,
    );
    assert.notEqual(
      (await db.query("select form_id from public.form")).rows[0].form_id,
      before[0].form_id,
    );
    assert.equal((await db.query("select count(*)::int n from public.form")).rows[0].n, 1);
    await db.exec("update public.form set last_active_at = now() - interval '91 days'");
    await authenticated(
      db,
      owner,
      "select * from public.update_form_component('styleNotes', $1::jsonb)",
      [JSON.stringify("Updated")],
    );
    const updated = (await db.query("select * from public.form")).rows;
    assert.equal(updated[0].last_active_at.getTime(), updated[0].updated_at.getTime());
    assert.ok(updated[0].last_active_at > before[0].updated_at);
    await assert.rejects(
      authenticated(db, owner, "select * from public.update_form_component('walking', $1::jsonb)", [
        JSON.stringify("invalid"),
      ]),
    );
    assert.deepEqual((await db.query("select * from public.form")).rows, updated);
    assert.deepEqual(await authenticated(db, stranger, "select public.load_my_form() as profile"), [
      { profile: null },
    ]);
    await assert.rejects(
      authenticated(db, owner, "update public.form set last_active_at = now()"),
      { code: "42501" },
    );
    await assert.rejects(
      authenticated(db, owner, "select wayfarers_private.cleanup_anonymous_profiles(false,100)"),
      { code: "42501" },
    );
  } finally {
    await db.close();
  }
});

test("expiry uses activity or creation, with an inclusive 90-day boundary", async () => {
  const db = await database();
  try {
    await save(db);
    await db.exec(
      "update public.form set created_at = '2026-01-01Z', last_active_at = '2026-01-01Z'",
    );
    for (const [cutoff, expired] of [
      ["2025-12-31T23:59:59.999Z", false],
      ["2026-01-01T00:00:00Z", true],
      ["2026-01-01T00:00:00.001Z", true],
    ])
      assert.equal(
        (
          await db.query("select wayfarers_private.anonymous_profile_expired($1,$2) as expired", [
            owner,
            cutoff,
          ])
        ).rows[0].expired,
        expired,
      );
    await authenticated(db, owner, "select public.load_my_form()");
    assert.equal((await cleanup(db)).eligible_users, 0);
    // An old identity with no Form uses Auth creation time.
    await db.exec(
      `update auth.users set created_at = now() - interval '91 days' where id = '${stranger}'`,
    );
    await authenticated(db, stranger, "select public.load_my_form()");
    assert.equal((await cleanup(db)).eligible_users, 1);
    await db.exec(`update auth.users set is_anonymous = false where id = '${stranger}'`);
    assert.equal((await cleanup(db)).eligible_users, 0);
  } finally {
    await db.close();
  }
});

test("cleanup previews, bounds batches, cascades expired data and preserves retained/permanent users", async () => {
  const db = await database();
  const permanent = "33333333-3333-4333-8333-333333333333";
  const empty = "44444444-4444-4444-8444-444444444444";
  try {
    await db.query(
      "insert into auth.users(id,is_anonymous,created_at) values ($1,false,now()-interval '91 days'),($2,true,now()-interval '91 days')",
      [permanent, empty],
    );
    await save(db);
    await save(db, stranger);
    await save(db, permanent);
    await db.exec(
      "update public.form set created_at=now()-interval '91 days'; update public.form set last_active_at=now()-interval '91 days'",
    );
    await authenticated(db, stranger, "select public.load_my_form()");
    assert.equal((await cleanup(db)).eligible_users, 2);
    assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 4);
    assert.equal((await cleanup(db, false, 1)).deleted_users, 1);
    assert.equal((await cleanup(db, false, 1)).deleted_users, 1);
    assert.deepEqual(
      (await db.query("select id from auth.users order by id")).rows.map((r) => r.id),
      [stranger, permanent],
    );
    for (const table of ["form", ...detailTables]) {
      assert.equal(
        (
          await db.query(
            `select count(*)::int n from public.${table} d join public.form f using(form_id) where f.user_id=$1`,
            [owner],
          )
        ).rows[0].n,
        0,
      );
    }
    assert.equal((await db.query("select count(*)::int n from public.country")).rows[0].n, 249);
    assert.equal((await cleanup(db, false)).deleted_users, 0);
    await assert.rejects(cleanup(db, false, 0));
  } finally {
    await db.close();
  }
});

test("unowned legacy records expire by creation age without being reassigned", async () => {
  const db = new PGlite();
  try {
    await db.exec(bootstrap + migrations[0]);
    const answers = questionnaire();
    const mapping = {
      departure_date: "departureDate",
      return_date: "returnDate",
      starting_location: "startingLocation",
      ending_location: "endingLocation",
      interest_scores: "interests",
      top_interests: "topInterests",
      travel_pace: "pace",
      adventure_level: "adventureLevel",
      tourist_preference: "touristPreference",
      daily_schedule: "dailySchedule",
      free_time_preference: "freeTime",
      style_notes: "styleNotes",
      max_daily_travel_time: "dailyTravelTime",
      visited_places: "visitedPlaces",
      activities_to_avoid: "avoidActivities",
      additional_instructions: "additionalInstructions",
    };
    for (const [id, created_at] of [
      [owner, "2000-01-01Z"],
      [stranger, "2999-01-01Z"],
    ]) {
      await db.query(
        "insert into public.trip_profiles select (jsonb_populate_record(null::public.trip_profiles, $1::jsonb)).*",
        [
          JSON.stringify({
            ...answers,
            ...Object.fromEntries(
              Object.entries(mapping).map(([column, key]) => [column, answers[key]]),
            ),
            id,
            session_id: owner,
            created_at,
          }),
        ],
      );
    }
    for (const migration of migrations.slice(1)) await db.exec(migration);
    assert.equal((await cleanup(db)).unowned_profiles, 1);
    assert.equal((await cleanup(db, false, 1)).unowned_profiles, 1);
    assert.deepEqual(
      (await db.query("select id, user_id from wayfarers_legacy.trip_profiles")).rows,
      [{ id: stranger, user_id: null }],
    );
    assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 2);
  } finally {
    await db.close();
  }
});

test("upgrade preserves existing activity, falls back to creation and removes the activity table", async () => {
  const db = new PGlite();
  try {
    await db.exec(bootstrap + migrations.slice(0, -2).join("\n"));
    await save(db);
    await save(db, stranger);
    await db.exec(`update public.form set created_at='2026-01-01Z';
      update wayfarers_private.profile_activity set last_active_at='2026-02-01Z' where user_id='${owner}';
      delete from wayfarers_private.profile_activity where user_id='${stranger}';`);
    const before = (await db.query("select * from public.form order by user_id")).rows;
    await db.exec(migrations.at(-2));
    const after = (await db.query("select * from public.form order by user_id")).rows;
    assert.deepEqual(
      (
        await db.query(
          "select form_id, user_id, json, created_at, updated_at from public.form order by user_id",
        )
      ).rows,
      before,
    );
    assert.equal(after[0].last_active_at.toISOString(), "2026-02-01T00:00:00.000Z");
    assert.equal(after[1].last_active_at.toISOString(), "2026-01-01T00:00:00.000Z");
    assert.equal(
      (await db.query("select to_regclass('wayfarers_private.profile_activity') as old")).rows[0]
        .old,
      null,
    );
  } finally {
    await db.close();
  }
});
