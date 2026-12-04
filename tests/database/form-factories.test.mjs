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

async function asRole(db, role, userId, run) {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const value = await run();
    await db.exec("commit");
    return value;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

function save(db, answers = questionnaire(), userId = owner) {
  return asRole(
    db,
    "authenticated",
    userId,
    async () =>
      (
        await db.query("select * from public.insert_or_update_form($1::jsonb)", [
          JSON.stringify(answers),
        ])
      ).rows[0],
  );
}

async function snapshot(db) {
  const result = {};
  for (const table of [...tables, "auth.users", "wayfarers_legacy.trip_profiles"]) {
    const name = table.includes(".") ? table : `public.${table}`;
    result[table] = (
      await db.query(`select to_jsonb(t) as row from ${name} t order by to_jsonb(t)::text`)
    ).rows;
  }
  return result;
}

test("factories insert complete mappings and replace only the caller's Form", async () => {
  const db = await database();
  try {
    const identities = (await db.query("select * from auth.users order by id")).rows;
    const first = await save(db);
    assert.equal(typeof first.form_id, "string");
    assert.equal(first.user_id, owner);
    assert.deepEqual(first.json, questionnaire());
    assert.equal(first.created_at.getTime(), first.updated_at.getTime());
    const trip = (await db.query("select to_jsonb(t) - 'form_id' as row from public.trip t"))
      .rows[0].row;
    assert.deepEqual(trip, {
      departure_date: "2027-04-03",
      return_date: "2027-04-10",
      number_of_travellers: 1,
      travel_companions: "Solo",
      starting_location: questionnaire().startingLocation,
      ending_location: questionnaire().endingLocation,
      transport_preference: "Public transport",
    });
    assert.deepEqual(
      (await db.query("select type::text, score, top_3 from public.interest i order by i.type"))
        .rows,
      [
        { type: "Nature & scenery", score: 8, top_3: true },
        { type: "Adventure & outdoor activities", score: 2, top_3: false },
        { type: "Cities & culture", score: 9, top_3: true },
        { type: "Food & local experiences", score: 10, top_3: true },
        { type: "Shopping & entertainment", score: 1, top_3: false },
        { type: "Photography & sightseeing", score: 7, top_3: false },
        { type: "Relaxation & leisure", score: 5, top_3: false },
        { type: "Hidden gems & local discoveries", score: 6, top_3: false },
      ],
    );
    assert.deepEqual(
      (await db.query("select to_jsonb(s) - 'form_id' as row from public.travel_style s")).rows[0]
        .row,
      {
        travel_pace: "Balanced",
        adventure_level: "Moderate",
        tourist_preference: "A mixture of both",
        daily_schedule: "Flexible schedule",
        free_time_preference: "Some free time",
        additional_travel_instructions: questionnaire().styleNotes,
      },
    );
    assert.deepEqual(
      (await db.query("select to_jsonb(p) - 'form_id' as row from public.practical_preference p"))
        .rows[0].row,
      {
        budget_preference: "Mid-range",
        accommodation_preference: "Hotels",
        max_daily_travel_time: "1–2 hours",
        walking_preference: "Moderate walking",
        previously_visited_places: questionnaire().visitedPlaces,
        activities_to_avoid: questionnaire().avoidActivities,
        additional_travel_instructions: questionnaire().additionalInstructions,
      },
    );
    assert.deepEqual(
      (await db.query("select location from public.destination order by location")).rows.map(
        (r) => r.location,
      ),
      [...questionnaire().destinations].sort(),
    );

    const other = await save(db, questionnaire(), stranger);
    const replacementAnswers = questionnaire({
      destinations: ["Osaka, Japan", "New destination"],
      styleNotes: "Changed",
    });
    const second = await save(db, {
      ...replacementAnswers,
      user_id: stranger,
      profile_id: stranger,
      form_id: other.form_id,
      created_at: "1900-01-01",
      updated_at: "1900-01-01",
    });
    assert.notEqual(second.form_id, first.form_id);
    assert.equal(second.user_id, owner);
    assert.deepEqual(second.json, replacementAnswers);
    assert.ok(second.created_at > first.created_at);
    assert.equal(second.created_at.getTime(), second.updated_at.getTime());
    assert.deepEqual((await db.query("select * from auth.users order by id")).rows, identities);
    assert.deepEqual(
      (await db.query("select json from public.form where user_id=$1", [stranger])).rows[0].json,
      other.json,
    );
    for (const table of ["form", ...detailTables]) {
      assert.equal(
        (
          await db.query(`select count(*)::int n from public.${table} where form_id=$1`, [
            first.form_id,
          ])
        ).rows[0].n,
        0,
      );
    }
    assert.equal((await db.query("select count(*)::int n from public.location")).rows[0].n, 4);
    assert.equal((await db.query("select count(*)::int n from public.form")).rows[0].n, 2);
    await db.exec("alter sequence public.form_form_id_seq restart with 9007199254740993");
    assert.equal((await save(db)).form_id, "9007199254740993");
  } finally {
    await db.close();
  }
});

test("failed replacements roll back the previous JSON, every child, and new lookup values", async (t) => {
  const db = await database();
  try {
    await save(db);
    const before = await snapshot(db);
    for (const [name, answers] of [
      [
        "late enum failure after lookup insertion",
        questionnaire({ destinations: ["Must roll back"], walking: "invalid" }),
      ],
      ["duplicate destinations", questionnaire({ destinations: ["Duplicate", "Duplicate"] })],
      ["oversized destination", questionnaire({ destinations: ["x".repeat(121)] })],
      ["blank destination", questionnaire({ destinations: [" "] })],
      ["invalid date", questionnaire({ returnDate: "invalid" })],
      [
        "out of range score",
        questionnaire({ interests: { ...questionnaire().interests, nature: 11 } }),
      ],
      [
        "fractional score",
        questionnaire({ interests: { ...questionnaire().interests, nature: 2.5 } }),
      ],
      ["missing score", questionnaire({ interests: { nature: 8 } })],
      [
        "unknown interest",
        questionnaire({ interests: { ...questionnaire().interests, unknown: 1 } }),
      ],
      ["unknown favourite", questionnaire({ topInterests: ["nature", "food", "unknown"] })],
      ["duplicate favourite", questionnaire({ topInterests: ["nature", "food", "food"] })],
      ["empty destinations", questionnaire({ destinations: [] })],
      ["nonstring destination", questionnaire({ destinations: [null] })],
      ["missing required collection", { ...questionnaire(), interests: undefined }],
      ["invalid string field", questionnaire({ styleNotes: {} })],
      ["invalid traveller type", questionnaire({ travellers: "1" })],
      ["nonobject", []],
      ["null", null],
    ]) {
      await t.test(name, async () => {
        await assert.rejects(save(db, answers));
        assert.deepEqual(await snapshot(db), before);
      });
    }
    await db.query("delete from public.form where user_id=$1", [owner]);
    const empty = await snapshot(db);
    await assert.rejects(save(db, questionnaire({ walking: "invalid" })));
    assert.deepEqual(await snapshot(db), empty, "failed first save leaves no partial form");
  } finally {
    await db.close();
  }
});

test("only authenticated owner-scoped RPC execution is allowed; reads retain RLS", async () => {
  const db = await database();
  try {
    await save(db);
    for (const table of ["form", ...detailTables]) {
      await asRole(db, "authenticated", stranger, async () => {
        assert.equal((await db.query(`select count(*)::int n from public.${table}`)).rows[0].n, 0);
      });
      await asRole(db, "authenticated", owner, async () => {
        assert.ok((await db.query(`select count(*)::int n from public.${table}`)).rows[0].n > 0);
      });
    }
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const table of tables) {
        for (const sql of [
          `insert into public.${table} overriding system value select * from public.${table}`,
          `update public.${table} set ${table === "location" ? "location=location" : table === "form" ? "json=json" : "form_id=form_id"}`,
          `delete from public.${table}`,
          `truncate public.${table} cascade`,
        ]) {
          await assert.rejects(
            asRole(db, role, owner, () => db.query(sql)),
            { code: "42501" },
          );
        }
      }
      await assert.rejects(
        asRole(db, role, owner, () =>
          db.query("select * from wayfarers_private.insert_form_helper($1,$2::jsonb)", [
            owner,
            JSON.stringify(questionnaire()),
          ]),
        ),
        { code: "42501" },
      );
      await assert.rejects(
        asRole(db, role, owner, () => db.query("select nextval('public.form_form_id_seq')")),
        { code: "42501" },
      );
      await assert.rejects(
        asRole(db, role, owner, () => db.query("select * from wayfarers_legacy.trip_profiles")),
        { code: "42501" },
      );
    }
    for (const [role, userId] of [
      ["anon", owner],
      ["authenticated", null],
      ["service_role", owner],
    ]) {
      await assert.rejects(
        asRole(db, role, userId, () =>
          db.query("select * from public.insert_or_update_form($1::jsonb)", [
            JSON.stringify(questionnaire()),
          ]),
        ),
        { code: "42501" },
      );
    }
    await assert.rejects(
      db.query("select * from wayfarers_private.insert_form_helper($1,$2::jsonb)", [
        stranger,
        JSON.stringify(questionnaire()),
      ]),
      { code: "42501" },
    );
    assert.equal(
      (await db.query("select to_regprocedure('public.save_my_trip_profile(jsonb)') as old"))
        .rows[0].old,
      null,
    );
    const functions = (
      await db.query(
        "select proname, prosecdef, proconfig from pg_proc where oid in ('public.insert_or_update_form(jsonb)'::regprocedure, 'wayfarers_private.insert_form_helper(uuid,jsonb)'::regprocedure) order by proname",
      )
    ).rows;
    assert.deepEqual(
      functions.map((r) => [r.proname, r.prosecdef]),
      [
        ["insert_form_helper", false],
        ["insert_or_update_form", true],
      ],
    );
    for (const row of functions)
      assert.ok(row.proconfig.includes("search_path=pg_catalog, pg_temp"));
    // A caller-controlled temporary table must never shadow the definer's tables.
    await db.exec(
      "create temporary table form(user_id uuid, json jsonb); set search_path=pg_temp,public",
    );
    await save(db, questionnaire({ styleNotes: "Unshadowed" }));
    assert.equal((await db.query("select count(*)::int n from pg_temp.form")).rows[0].n, 0);
    assert.equal(
      (await db.query("select json ->> 'styleNotes' as note from public.form")).rows[0].note,
      "Unshadowed",
    );
  } finally {
    await db.close();
  }
});

test("temporary types cannot shadow built-in types on the first privileged save", async () => {
  const db = await database();
  try {
    await db.exec(`
      create temporary table form(user_id pg_catalog.uuid, json pg_catalog.jsonb);
      create domain pg_temp.uuid as pg_catalog.uuid check (false);
      create domain pg_temp.text as pg_catalog.text check (false);
      create domain pg_temp.jsonb as pg_catalog.jsonb check (false);
      create domain pg_temp.date as pg_catalog.date check (false);
      set search_path=pg_temp,public;
    `);
    const saved = await asRole(
      db,
      "authenticated",
      owner,
      async () =>
        (
          await db.query("select * from public.insert_or_update_form($1::pg_catalog.jsonb)", [
            JSON.stringify(questionnaire()),
          ])
        ).rows[0],
    );
    assert.equal(saved.user_id, owner);
    assert.deepEqual(saved.json, questionnaire());
    assert.equal((await db.query("select count(*)::int n from pg_temp.form")).rows[0].n, 0);
  } finally {
    await db.close();
  }
});

test("application rows contain no injected credentials and leaked IDs confer no privileges", async () => {
  const db = await database();
  try {
    const saved = await save(db, {
      ...questionnaire(),
      access_token: "access-token-canary",
      refresh_token: "refresh-token-canary",
      service_role_key: "sb_secret_canary",
      session_id: stranger,
    });
    assert.deepEqual(saved.json, questionnaire());
    const stored = JSON.stringify(await snapshot(db));
    for (const canary of ["access-token-canary", "refresh-token-canary", "sb_secret_canary"])
      assert.equal(stored.includes(canary), false);
    const columns = (
      await db.query(
        "select column_name from information_schema.columns where table_schema='public' and table_name = any($1::text[])",
        [tables],
      )
    ).rows;
    assert.equal(
      columns.some((row) => /token|password|secret|session_hash/i.test(row.column_name)),
      false,
    );
    for (const table of ["form", ...detailTables]) {
      // Supplying a victim UUID in an unauthenticated role is still denied.
      await assert.rejects(
        asRole(db, "anon", owner, () =>
          db.query(`select * from public.${table} where form_id=$1`, [saved.form_id]),
        ),
        { code: "42501" },
      );
      await asRole(db, "authenticated", null, async () => {
        assert.equal((await db.query(`select count(*)::int n from public.${table}`)).rows[0].n, 0);
      });
      await asRole(db, "authenticated", stranger, async () => {
        assert.equal(
          (
            await db.query(`select count(*)::int n from public.${table} where form_id=$1`, [
              saved.form_id,
            ])
          ).rows[0].n,
          0,
        );
      });
    }
    await assert.rejects(
      asRole(db, "authenticated", null, () =>
        db.query("select * from public.insert_or_update_form($1::jsonb)", [
          JSON.stringify(questionnaire()),
        ]),
      ),
      { code: "42501" },
    );
    const strangerSave = await save(
      db,
      { ...questionnaire(), user_id: owner, form_id: saved.form_id },
      stranger,
    );
    assert.equal(strangerSave.user_id, stranger);
    assert.equal(
      (await db.query("select form_id::text as id from public.form where user_id=$1", [owner]))
        .rows[0].id,
      saved.form_id,
    );
  } finally {
    await db.close();
  }
});

test("every categorical factory branch maps to the agreed SQL enum", async () => {
  const db = await database();
  const keys = [
    "companions",
    "transport",
    "pace",
    "adventureLevel",
    "touristPreference",
    "dailySchedule",
    "freeTime",
    "budget",
    "accommodation",
    "dailyTravelTime",
    "walking",
  ];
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
      await save(
        db,
        questionnaire(Object.fromEntries(keys.map((key, j) => [key, variants[i][j]]))),
      );
      const row = (
        await db.query(`select t.travel_companions, t.transport_preference,
        s.travel_pace, s.adventure_level, s.tourist_preference, s.daily_schedule, s.free_time_preference,
        p.budget_preference, p.accommodation_preference, p.max_daily_travel_time, p.walking_preference
        from public.trip t join public.travel_style s using(form_id) join public.practical_preference p using(form_id)`)
      ).rows[0];
      assert.deepEqual(Object.values(row), expected[i]);
    }
  } finally {
    await db.close();
  }
});

test("deleting an Auth account cascades its Form and answers without affecting other owners", async () => {
  const db = await database();
  try {
    const owned = await save(db);
    const other = await save(db, questionnaire({ styleNotes: "Other owner" }), stranger);
    await assert.rejects(
      asRole(db, "authenticated", owner, () =>
        db.query("delete from auth.users where id=$1", [owner]),
      ),
      { code: "42501" },
    );
    await db.query("delete from auth.users where id=$1", [owner]);
    for (const table of ["form", ...detailTables]) {
      assert.equal(
        (
          await db.query(`select count(*)::int n from public.${table} where form_id=$1`, [
            owned.form_id,
          ])
        ).rows[0].n,
        0,
      );
    }
    assert.deepEqual(
      (await db.query("select json from public.form where user_id=$1", [stranger])).rows[0].json,
      other.json,
    );
    assert.equal(
      (
        await db.query("select count(*)::int n from public.interest where form_id=$1", [
          other.form_id,
        ])
      ).rows[0].n,
      8,
    );
    assert.equal(
      (
        await db.query("select count(*)::int n from public.destination where form_id=$1", [
          other.form_id,
        ])
      ).rows[0].n,
      3,
    );
    assert.equal((await db.query("select count(*)::int n from public.location")).rows[0].n, 3);
    assert.deepEqual((await db.query("select id from auth.users")).rows, [{ id: stranger }]);
  } finally {
    await db.close();
  }
});

test("manual deletion selects only a sole account and refuses ambiguous selection", async () => {
  const db = await database();
  try {
    await save(db);
    await save(db, questionnaire(), stranger);
    const script = await readFile(new URL("../manual-testing/delete-account.sql", import.meta.url), "utf8");
    await db.exec(script.split("-- EXECUTE DELETION")[0]);
    const before = await snapshot(db);
    await assert.rejects(db.query("select * from pg_temp.delete_local_account()"), /Multiple local accounts exist/);
    assert.deepEqual(await snapshot(db), before);
    assert.deepEqual(
      (await db.query("select * from pg_temp.delete_local_account($1::uuid)", [stranger])).rows,
      [{ forms_deleted: 1, archived_profiles_deleted: 0, accounts_deleted: 1 }],
    );
    // Execute the unmodified manual file against the sole remaining test owner.
    const results = await db.exec(script);
    assert.deepEqual(results.at(-1).rows,
      [{ forms_deleted: 1, archived_profiles_deleted: 0, accounts_deleted: 1 }],
    );
    for (const table of ["auth.users", "public.form", ...detailTables.map((t) => `public.${t}`)]) {
      assert.equal((await db.query(`select count(*)::int n from ${table}`)).rows[0].n, 0);
    }
    assert.equal((await db.query("select count(*)::int n from public.location")).rows[0].n, 3);
    assert.deepEqual(
      (await db.query("select * from pg_temp.delete_local_account()")).rows,
      [{ forms_deleted: 0, archived_profiles_deleted: 0, accounts_deleted: 0 }],
    );
  } finally {
    await db.close();
  }
});

test("manual Location cleanup deletes only unreferenced rows and retains shared destinations", async () => {
  const db = await database();
  try {
    await save(db);
    await save(db, questionnaire(), stranger);
    await db.query("insert into public.location(location) values ($1)", ["Unused test location"]);
    const [inspect, remove] = await Promise.all(
      ["unused-locations.sql", "delete-unused-locations.sql"].map((name) =>
        readFile(new URL(`../manual-testing/${name}`, import.meta.url), "utf8"),
      ),
    );
    const unused = [{ location: "Unused test location" }];
    assert.deepEqual((await db.query(inspect)).rows, unused);
    assert.deepEqual((await db.query(remove)).rows, unused);
    assert.deepEqual((await db.query(inspect)).rows, []);
    assert.deepEqual((await db.query(remove)).rows, []);
    assert.equal((await db.query("select count(*)::int n from public.location")).rows[0].n, 3);
    assert.equal((await db.query("select count(*)::int n from public.destination")).rows[0].n, 6);
  } finally {
    await db.close();
  }
});

test("replacing a migrated Form preserves archived profile identity and timestamps", async () => {
  const db = new PGlite();
  try {
    await db.exec(bootstrap);
    for (const sql of migrations.slice(0, 3)) await db.exec(sql);
    const answers = questionnaire();
    const legacyKeys = {
      destinations: "destinations",
      departure_date: "departureDate",
      return_date: "returnDate",
      travellers: "travellers",
      companions: "companions",
      starting_location: "startingLocation",
      ending_location: "endingLocation",
      transport: "transport",
      interest_scores: "interests",
      top_interests: "topInterests",
      travel_pace: "pace",
      adventure_level: "adventureLevel",
      tourist_preference: "touristPreference",
      daily_schedule: "dailySchedule",
      free_time_preference: "freeTime",
      style_notes: "styleNotes",
      budget: "budget",
      accommodation: "accommodation",
      max_daily_travel_time: "dailyTravelTime",
      walking: "walking",
      visited_places: "visitedPlaces",
      activities_to_avoid: "avoidActivities",
      additional_instructions: "additionalInstructions",
    };
    await asRole(db, "authenticated", owner, () =>
      db.query("select * from public.save_my_trip_profile($1::jsonb)", [
        JSON.stringify(
          Object.fromEntries(
            Object.entries(legacyKeys).map(([column, key]) => [column, answers[key]]),
          ),
        ),
      ]),
    );
    const original = (await db.query("select to_jsonb(p) as row from public.trip_profiles p")).rows;
    for (const sql of migrations.slice(3)) await db.exec(sql);
    const migrated = (await db.query("select * from public.form")).rows[0];
    const replacement = await save(db, questionnaire({ styleNotes: "After upgrade" }));
    assert.notEqual(replacement.form_id, String(migrated.form_id));
    assert.equal(replacement.user_id, owner);
    assert.deepEqual(
      (await db.query("select to_jsonb(p) as row from wayfarers_legacy.trip_profiles p")).rows,
      original,
    );
    assert.equal((await db.query("select count(*)::int n from auth.users")).rows[0].n, 2);
  } finally {
    await db.close();
  }
});
