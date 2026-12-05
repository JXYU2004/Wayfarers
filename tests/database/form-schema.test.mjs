// Real PostgreSQL/WASM constraints, transactions and roles; not a hosted Auth test.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrations = await Promise.all(
  [
    "20261201000000_create_trip_profiles.sql",
    "20261203000000_own_trip_profiles.sql",
    "20261203010000_single_owned_profile.sql",
    "20261204000000_form_schema.sql",
  ].map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")),
);
const owner = "11111111-1111-4111-8111-111111111111";
const stranger = "22222222-2222-4222-8222-222222222222";
const profileId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const legacyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const createdAt = "2026-11-01T01:02:03.000Z";
const updatedAt = "2026-12-01T04:05:06.000Z";

function fixture(overrides = {}) {
  return {
    id: profileId,
    session_id: null,
    user_id: owner,
    destinations: ["Japan", "Kyoto, Japan", "Osaka, Japan"],
    departure_date: "2027-04-03",
    return_date: "2027-04-10",
    travellers: 1,
    companions: "solo",
    starting_location: "Kyoto Station, Japan",
    ending_location: "Kansai International Airport, Japan",
    transport: "public",
    interest_scores: {
      nature: 8,
      adventure: 2,
      culture: 9,
      food: 10,
      shopping: 1,
      photography: 7,
      relaxation: 5,
      hiddenGems: 6,
    },
    top_interests: ["culture", "food", "nature"],
    travel_pace: "balanced",
    adventure_level: "moderate",
    tourist_preference: "mixture",
    daily_schedule: "flexible",
    free_time_preference: "some",
    style_notes: "Keep a quiet afternoon.",
    budget: "midrange",
    accommodation: "hotels",
    max_daily_travel_time: "1to2",
    walking: "moderate",
    visited_places: "Tokyo; happy to revisit.",
    activities_to_avoid: "Theme parks",
    additional_instructions: "Vegetarian meals",
    created_at: createdAt,
    updated_at: updatedAt,
    ...overrides,
  };
}

const expectedJson = {
  destinations: ["Japan", "Kyoto, Japan", "Osaka, Japan"],
  departureDate: "2027-04-03",
  returnDate: "2027-04-10",
  travellers: 1,
  companions: "solo",
  startingLocation: "Kyoto Station, Japan",
  endingLocation: "Kansai International Airport, Japan",
  transport: "public",
  interests: {
    nature: 8,
    adventure: 2,
    culture: 9,
    food: 10,
    shopping: 1,
    photography: 7,
    relaxation: 5,
    hiddenGems: 6,
  },
  topInterests: ["culture", "food", "nature"],
  pace: "balanced",
  adventureLevel: "moderate",
  touristPreference: "mixture",
  dailySchedule: "flexible",
  freeTime: "some",
  styleNotes: "Keep a quiet afternoon.",
  budget: "midrange",
  accommodation: "hotels",
  dailyTravelTime: "1to2",
  walking: "moderate",
  visitedPlaces: "Tokyo; happy to revisit.",
  avoidActivities: "Theme parks",
  additionalInstructions: "Vegetarian meals",
};

async function oldDatabase() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, is_anonymous boolean not null default true);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to public;
    grant execute on function auth.uid() to public;
    insert into auth.users(id) values ('${owner}'), ('${stranger}');
  `);
  for (const sql of migrations.slice(0, 3)) await db.exec(sql);
  return db;
}

async function addLegacyRow(db, row) {
  await db.query(
    "insert into public.trip_profiles select * from jsonb_populate_record(null::public.trip_profiles, $1::jsonb)",
    [JSON.stringify(row)],
  );
}

async function count(db, table) {
  return (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n;
}

async function asRole(db, role, userId, run) {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    if (userId) await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await run();
  } finally {
    await db.exec("rollback");
  }
}

test("fresh install references existing Supabase ownership directly from Form", async () => {
  const db = await oldDatabase();
  try {
    await db.exec(migrations[3]);
    assert.equal(await count(db, "public.form"), 0);
    assert.equal(await count(db, "wayfarers_legacy.trip_profiles"), 0);
    const absent = await db.query(
      "select to_regclass('public.trip_profiles') as profile, to_regclass('public.session') as session, to_regclass('public.country') as country, to_regprocedure('public.save_my_trip_profile(jsonb)') as old_rpc",
    );
    assert.deepEqual(absent.rows[0], {
      profile: null,
      session: null,
      country: null,
      old_rpc: null,
    });
    const formColumns = (
      await db.query(
        "select column_name from information_schema.columns where table_schema='public' and table_name='form'",
      )
    ).rows.map((r) => r.column_name);
    assert.equal(formColumns.includes("schema_version"), false);
    assert.equal(formColumns.includes("profile_id"), false);
    assert.equal(formColumns.includes("user_id"), true);
    assert.equal(await count(db, "auth.users"), 2, "migration does not create new auth identities");
    await asRole(db, "authenticated", owner, async () =>
      assert.equal(await count(db, "public.form"), 0),
    );
  } finally {
    await db.close();
  }
});

test("upgrade preserves answers, Supabase owners, timestamps and original legacy records", async () => {
  const db = await oldDatabase();
  try {
    await addLegacyRow(db, fixture());
    await db.exec("alter table public.trip_profiles drop constraint trip_profiles_require_owner");
    const unowned = fixture({
      id: legacyId,
      user_id: null,
      destinations: ["Original legacy place"],
      interest_scores: { legacy: "unparsed" },
    });
    await addLegacyRow(db, unowned);
    await db.exec(
      "alter table public.trip_profiles add constraint trip_profiles_require_owner check (user_id is not null) not valid",
    );
    await db.exec(migrations[3]);
    const archivedProfile = (
      await db.query("select * from wayfarers_legacy.trip_profiles where id=$1", [profileId])
    ).rows[0];
    assert.equal(archivedProfile.id, profileId);
    assert.equal(archivedProfile.user_id, owner);
    assert.equal(archivedProfile.created_at.toISOString(), createdAt);
    assert.equal(archivedProfile.updated_at.toISOString(), updatedAt);
    const form = (await db.query("select * from public.form")).rows[0];
    assert.equal(form.user_id, owner);
    assert.equal(BigInt(form.form_id) > 0n, true);
    assert.deepEqual(form.json, expectedJson);
    assert.equal(form.created_at.toISOString(), createdAt);
    assert.equal(form.updated_at.toISOString(), updatedAt);
    assert.equal(await count(db, "public.interest"), 8);
    assert.deepEqual(
      Object.fromEntries(
        (await db.query("select type::text, score from public.interest")).rows.map((r) => [
          r.type,
          r.score,
        ]),
      ),
      {
        "Nature & scenery": 8,
        "Adventure & outdoor activities": 2,
        "Cities & culture": 9,
        "Food & local experiences": 10,
        "Shopping & entertainment": 1,
        "Photography & sightseeing": 7,
        "Relaxation & leisure": 5,
        "Hidden gems & local discoveries": 6,
      },
    );
    assert.equal(
      (await db.query("select count(*)::int n from public.interest where top_3")).rows[0].n,
      3,
    );
    assert.deepEqual(
      (await db.query("select type::text, score from public.interest where top_3 order by score"))
        .rows,
      [
        { type: "Nature & scenery", score: 8 },
        { type: "Cities & culture", score: 9 },
        { type: "Food & local experiences", score: 10 },
      ],
    );
    const trip = (
      await db.query(
        "select travel_companions::text, transport_preference::text, starting_location, ending_location from public.trip",
      )
    ).rows[0];
    assert.deepEqual(trip, {
      travel_companions: "Solo",
      transport_preference: "Public transport",
      starting_location: expectedJson.startingLocation,
      ending_location: expectedJson.endingLocation,
    });
    assert.deepEqual(
      (
        await db.query(
          "select travel_pace::text, adventure_level::text, tourist_preference::text, daily_schedule::text, free_time_preference::text, additional_travel_instructions from public.travel_style",
        )
      ).rows[0],
      {
        travel_pace: "Balanced",
        adventure_level: "Moderate",
        tourist_preference: "A mixture of both",
        daily_schedule: "Flexible schedule",
        free_time_preference: "Some free time",
        additional_travel_instructions: expectedJson.styleNotes,
      },
    );
    assert.deepEqual(
      (
        await db.query(
          "select budget_preference::text, accommodation_preference::text, max_daily_travel_time::text, walking_preference::text, previously_visited_places, activities_to_avoid, additional_travel_instructions from public.practical_preference",
        )
      ).rows[0],
      {
        budget_preference: "Mid-range",
        accommodation_preference: "Hotels",
        max_daily_travel_time: "1–2 hours",
        walking_preference: "Moderate walking",
        previously_visited_places: expectedJson.visitedPlaces,
        activities_to_avoid: expectedJson.avoidActivities,
        additional_travel_instructions: expectedJson.additionalInstructions,
      },
    );
    assert.deepEqual(
      (await db.query("select location from public.location order by location")).rows.map(
        (r) => r.location,
      ),
      ["Japan", "Kyoto, Japan", "Osaka, Japan"],
    );
    assert.equal(await count(db, "public.destination"), 3);
    assert.equal(await count(db, "wayfarers_legacy.trip_profiles"), 2);
    const archived = (
      await db.query(
        "select user_id, destinations from wayfarers_legacy.trip_profiles where id=$1",
        [legacyId],
      )
    ).rows[0];
    assert.deepEqual(archived, { user_id: null, destinations: unowned.destinations });

    for (const table of [
      "form",
      "interest",
      "trip",
      "destination",
      "travel_style",
      "practical_preference",
    ]) {
      await asRole(db, "authenticated", owner, async () =>
        assert.equal((await count(db, `public.${table}`)) > 0, true),
      );
      await asRole(db, "authenticated", stranger, async () =>
        assert.equal(await count(db, `public.${table}`), 0),
      );
      await asRole(db, "anon", null, async () =>
        assert.rejects(db.query(`select * from public.${table}`), { code: "42501" }),
      );
    }
    await asRole(db, "authenticated", stranger, async () =>
      assert.equal(await count(db, "public.location"), 3),
    );
    for (const role of ["anon", "authenticated", "service_role"]) {
      await asRole(db, role, owner, async () =>
        assert.rejects(db.query("select * from wayfarers_legacy.trip_profiles"), { code: "42501" }),
      );
    }
    await asRole(db, "authenticated", owner, async () =>
      assert.rejects(db.query("delete from public.form"), { code: "42501" }),
    );
    await asRole(db, "authenticated", owner, async () =>
      assert.rejects(db.query("update public.location set location='changed'"), { code: "42501" }),
    );
    await asRole(db, "authenticated", owner, async () =>
      assert.rejects(db.query("insert into public.form(user_id,json) values ($1,'{}')", [owner]), {
        code: "42501",
      }),
    );
    for (const table of [
      "form",
      "interest",
      "trip",
      "location",
      "destination",
      "travel_style",
      "practical_preference",
    ]) {
      const privileges = (
        await db.query(
          "select has_table_privilege('authenticated',$1,'INSERT') as ins, has_table_privilege('authenticated',$1,'UPDATE') as upd, has_table_privilege('authenticated',$1,'DELETE') as del",
          [`public.${table}`],
        )
      ).rows[0];
      assert.deepEqual(privileges, { ins: false, upd: false, del: false });
    }
    await db.query("delete from public.form where form_id=$1", [form.form_id]);
    for (const table of ["interest", "trip", "destination", "travel_style", "practical_preference"])
      assert.equal(await count(db, `public.${table}`), 0);
    assert.equal(await count(db, "auth.users"), 2);
    assert.equal(await count(db, "public.location"), 3);
    assert.equal(await count(db, "wayfarers_legacy.trip_profiles"), 2);
    const replacement = (
      await db.query("insert into public.form(user_id,json) values ($1,'{}') returning *", [owner])
    ).rows[0];
    assert.notEqual(String(replacement.form_id), String(form.form_id));
    assert.equal(replacement.created_at.getTime(), replacement.updated_at.getTime());
    await assert.rejects(
      db.query("insert into public.form(user_id,json) values ($1,'{}')", [owner]),
      { code: "23505" },
    );
    await assert.rejects(
      db.query("insert into public.form(user_id,json) values ($1,'[]')", [
        "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ]),
      { code: "23514" },
    );
    await assert.rejects(
      db.query("insert into public.form(user_id,json) values ($1,'{}')", [
        "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ]),
      { code: "23503" },
    );
    await db.exec("alter sequence public.form_form_id_seq restart with 9007199254740993");
    await db.query("delete from public.form where user_id=$1", [owner]);
    const large = (
      await db.query(
        "insert into public.form(user_id,json) values ($1,'{}') returning form_id::text as id",
        [owner],
      )
    ).rows[0];
    assert.equal(large.id, "9007199254740993");
    await db.query("delete from auth.users where id=$1", [owner]);
    assert.equal(await count(db, "public.form"), 0, "deleting the owner cascades its current Form");
    assert.equal(
      await count(db, "wayfarers_legacy.trip_profiles"),
      1,
      "owned archive rows cascade too",
    );
    assert.deepEqual(
      (await db.query("select id, user_id from wayfarers_legacy.trip_profiles")).rows,
      [{ id: legacyId, user_id: null }],
      "unowned archive records are preserved",
    );
    assert.equal(await count(db, "auth.users"), 1, "unrelated users are preserved");
    assert.equal(await count(db, "public.location"), 3, "shared locations are preserved");
  } finally {
    await db.close();
  }
});

test("all categorical backfill branches retain the agreed readable enum labels", async () => {
  const db = await oldDatabase();
  const variants = [
    [
      "solo",
      "public",
      "relaxed",
      "easy",
      "iconic",
      "early",
      "structured",
      "budget",
      "hostels",
      "under1",
      "minimal",
    ],
    [
      "friends",
      "car",
      "balanced",
      "moderate",
      "local",
      "flexible",
      "some",
      "midrange",
      "hotels",
      "1to2",
      "moderate",
    ],
    [
      "family",
      "combination",
      "packed",
      "adventurous",
      "mixture",
      "late",
      "spontaneous",
      "premium",
      "resorts",
      "2to3",
      "extensive",
    ],
    [
      "partner",
      "undecided",
      "relaxed",
      "easy",
      "iconic",
      "early",
      "structured",
      "luxury",
      "flexible",
      "3to5",
      "minimal",
    ],
    [
      "other",
      "public",
      "balanced",
      "moderate",
      "local",
      "flexible",
      "some",
      "undecided",
      "hotels",
      "flexible",
      "moderate",
    ],
  ];
  const expected = [
    [
      "Solo",
      "Public transport",
      "Relaxed",
      "Easy-going",
      "Iconic attractions",
      "Early starts",
      "A structured schedule",
      "Budget",
      "Hostels",
      "Less than 1 hour",
      "Minimal walking",
    ],
    [
      "Friends",
      "Rental car",
      "Balanced",
      "Moderate",
      "Local life & hidden gems",
      "Flexible schedule",
      "Some free time",
      "Mid-range",
      "Hotels",
      "1–2 hours",
      "Moderate walking",
    ],
    [
      "Family",
      "Combination",
      "Packed",
      "Adventurous",
      "A mixture of both",
      "Late mornings",
      "Spontaneous exploring",
      "Premium",
      "Resorts",
      "2–3 hours",
      "Extensive walking is fine",
    ],
    [
      "Partner",
      "Not decided yet",
      "Relaxed",
      "Easy-going",
      "Iconic attractions",
      "Early starts",
      "A structured schedule",
      "Luxury",
      "Flexible",
      "3–5 hours",
      "Minimal walking",
    ],
    [
      "Other",
      "Public transport",
      "Balanced",
      "Moderate",
      "Local life & hidden gems",
      "Flexible schedule",
      "Some free time",
      "Undecided",
      "Hotels",
      "Flexible",
      "Moderate walking",
    ],
  ];
  try {
    for (let i = 0; i < variants.length; i++) {
      const suffix = String(i + 1).padStart(12, "0");
      const user = `30000000-0000-4000-8000-${suffix}`;
      const id = `40000000-0000-4000-8000-${suffix}`;
      await db.query("insert into auth.users(id) values ($1)", [user]);
      const [
        companions,
        transport,
        travel_pace,
        adventure_level,
        tourist_preference,
        daily_schedule,
        free_time_preference,
        budget,
        accommodation,
        max_daily_travel_time,
        walking,
      ] = variants[i];
      await addLegacyRow(
        db,
        fixture({
          id,
          user_id: user,
          companions,
          transport,
          travel_pace,
          adventure_level,
          tourist_preference,
          daily_schedule,
          free_time_preference,
          budget,
          accommodation,
          max_daily_travel_time,
          walking,
        }),
      );
    }
    await db.exec(migrations[3]);
    const rows = (
      await db.query(`select t.travel_companions, t.transport_preference,
      s.travel_pace, s.adventure_level, s.tourist_preference, s.daily_schedule, s.free_time_preference,
      p.budget_preference, p.accommodation_preference, p.max_daily_travel_time, p.walking_preference
      from public.form f join public.trip t using(form_id) join public.travel_style s using(form_id)
      join public.practical_preference p using(form_id) order by f.user_id`)
    ).rows;
    assert.deepEqual(
      rows.map((r) => Object.values(r)),
      expected,
    );
    assert.equal(
      await count(db, "public.location"),
      3,
      "shared locations are not duplicated for each form",
    );
  } finally {
    await db.close();
  }
});

test("migration failures roll back schema and data instead of silently repairing answers", async (t) => {
  for (const [name, change] of [
    ["duplicate destinations", { destinations: ["Japan", "Japan"] }],
    ["blank destination", { destinations: [" "] }],
    ["oversized destination", { destinations: ["x".repeat(121)] }],
    ["unknown interest", { interest_scores: { nature: 8, culture: 9, food: 10, other: 1 } }],
    ["out of range score", { interest_scores: { nature: 11, culture: 9, food: 10 } }],
    ["missing favourite score", { interest_scores: { nature: 8 } }],
  ]) {
    await t.test(name, async () => {
      const db = await oldDatabase();
      try {
        await addLegacyRow(db, fixture(change));
        await assert.rejects(db.exec(migrations[3]), /requires explicit data repair/);
        await db.exec("rollback");
        assert.equal(await count(db, "public.trip_profiles"), 1);
        assert.deepEqual(
          (
            await db.query(
              "select to_regclass('public.form') as form, to_regnamespace('wayfarers_legacy')::text as archive",
            )
          ).rows[0],
          { form: null, archive: null },
        );
        assert.notEqual(
          (
            await db.query(
              "select to_regprocedure('public.save_my_trip_profile(jsonb)')::text as rpc",
            )
          ).rows[0].rpc,
          null,
        );
        const original = (
          await db.query("select destinations, interest_scores from public.trip_profiles")
        ).rows[0];
        assert.deepEqual(original.destinations, fixture(change).destinations);
        assert.deepEqual(original.interest_scores, fixture(change).interest_scores);
      } finally {
        await db.close();
      }
    });
  }
});
