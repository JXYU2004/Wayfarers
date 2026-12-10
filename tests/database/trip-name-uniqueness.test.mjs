import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, stranger, questionnaire } from "./support/form-database.mjs";

const additions = await Promise.all(
  ["20261209010000_recommendation_storage.sql", "20261210000000_trip_name_uniqueness.sql"].map(
    (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"),
  ),
);
const output = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);

async function recommendation(db, tripName, userId = owner) {
  const { departureDate, returnDate, destinations, interests } = questionnaire();
  return (
    await db.query("select public.save_recommendation($1, $2::jsonb, $3::jsonb) as result", [
      userId,
      JSON.stringify({ tripName, departureDate, returnDate, destinations, interests }),
      JSON.stringify(output),
    ])
  ).rows[0].result;
}

async function save(db, tripName) {
  return (
    await db.query("select * from public.insert_or_update_form($1::jsonb)", [
      JSON.stringify(questionnaire({ tripName })),
    ])
  ).rows[0];
}

async function assertName(db, form, name) {
  assert.equal(form.json.tripName, name);
  assert.deepEqual(
    (await db.query("select trip_name from public.trip where form_id = $1", [form.form_id])).rows,
    [{ trip_name: name }],
  );
}

test("trip naming after the additive migration", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + [...migrations, ...additions].join("\n"));

  async function scenario(name, run) {
    await t.test(name, async () => {
      await db.exec("begin");
      try {
        await db.query("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
        await run();
      } finally {
        await db.exec("rollback");
      }
    });
  }

  async function mutate(table, id, component, value) {
    const fn =
      table === "recommendation"
        ? "update_recommendation_component"
        : "update_saved_place_component";
    return (
      await db.query(`select public.${fn}($1, $2, $3::jsonb) as result`, [
        id,
        component,
        JSON.stringify(value),
      ])
    ).rows[0].result;
  }

  async function rejected(run, code) {
    await db.exec("savepoint rejected_mutation");
    await assert.rejects(run, { code });
    await db.exec("rollback to savepoint rejected_mutation");
  }

  await scenario(
    "recommendation names are unique per owner and UUID identity is retained",
    async () => {
      const first = await recommendation(db, "Japan holiday");
      const other = await recommendation(db, "Japan holiday", stranger);
      assert.notEqual(first.id, other.id);
      await db.exec("savepoint duplicate_name");
      await assert.rejects(recommendation(db, "Japan holiday"), { code: "23505" });
      await db.exec("rollback to savepoint duplicate_name");
      assert.equal(
        (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
        2,
      );
    },
  );

  await scenario(
    "full save checks all three cached names and returns the resolved Form and Trip",
    async () => {
      for (const name of ["Japan holiday", "Japan holiday (2)", "Japan holiday (3)"])
        await recommendation(db, name);
      await db.exec("set local role authenticated");
      await assertName(db, await save(db, "Japan holiday"), "Japan holiday (4)");
      // Saving a Form neither evicts a recommendation nor reserves another suffix.
      await assertName(db, await save(db, "Japan holiday"), "Japan holiday (4)");
      assert.equal(
        (await db.query("select count(*)::int as n from public.recommendation")).rows[0].n,
        3,
      );
    },
  );

  await scenario("full save uses the first free suffix and ignores other owners", async () => {
    await recommendation(db, "Japan holiday");
    await recommendation(db, "Japan holiday (3)");
    await recommendation(db, "Japan holiday (2)", stranger);
    await db.exec("set local role authenticated");
    await assertName(db, await save(db, "Japan holiday"), "Japan holiday (2)");
    await assertName(db, await save(db, "japan holiday"), "japan holiday");
  });

  await scenario("component rename resolves names and keeps JSON and Trip consistent", async () => {
    for (const name of ["Japan holiday", "Japan holiday (2)", "Japan holiday (3)"])
      await recommendation(db, name);
    await db.exec("set local role authenticated");
    await save(db, "Another trip");
    const renamed = (
      await db.query("select * from public.update_form_component('tripName', $1::jsonb)", [
        JSON.stringify("Japan holiday"),
      ])
    ).rows[0];
    await assertName(db, renamed, "Japan holiday (4)");
    const edited = (
      await db.query("select * from public.update_form_component('styleNotes', $1::jsonb)", [
        JSON.stringify("Keep an afternoon free."),
      ])
    ).rows[0];
    await assertName(db, edited, "Japan holiday (4)");
  });

  await scenario("existing parentheses are treated as part of the submitted name", async () => {
    await recommendation(db, "Japan holiday (2)");
    await db.exec("set local role authenticated");
    await assertName(db, await save(db, "Japan holiday (2)"), "Japan holiday (2) (2)");
  });

  await scenario("the private helper can exclude the recommendation being renamed", async () => {
    const current = await recommendation(db, "Japan holiday");
    await recommendation(db, "Japan holiday (2)");
    const result = await db.query(
      "select wayfarers_private.available_trip_name($1, 'Japan holiday', $2) as name",
      [owner, current.id],
    );
    assert.equal(result.rows[0].name, "Japan holiday");
    await db.exec("set local role authenticated; savepoint private_helper");
    await assert.rejects(
      db.query("select wayfarers_private.available_trip_name($1, 'Japan holiday')", [owner]),
      { code: "42501" },
    );
    await db.exec("rollback to savepoint private_helper");
  });

  await scenario(
    "each supported recommendation column updates independently without touching LRU metadata",
    async () => {
      let current = await recommendation(db, "Japan holiday");
      const changes = {
        trip_name: "Updated holiday",
        departure_date: "2027-04-04",
        return_date: "2027-04-12",
        destinations: ["France"],
        ...Object.fromEntries(
          [
            "nature",
            "adventure",
            "culture",
            "food",
            "shopping",
            "photography",
            "relaxation",
            "hidden_gems",
          ].map((key) => [`${key}_score`, 3]),
        ),
        ...Object.fromEntries(Object.keys(output.categories).map((key) => [key, []])),
      };
      await db.exec("set local role authenticated");
      for (const [column, value] of Object.entries(changes)) {
        const updated = await mutate("recommendation", current.id, column, value);
        assert.deepEqual(updated, { ...current, [column]: value });
        current = updated;
      }
      const place = output.categories.culture_and_heritage[0];
      const updated = await mutate("recommendation", current.id, "culture_and_heritage", [place]);
      assert.deepEqual(updated, { ...current, culture_and_heritage: [place] });
      const stored = (
        await db.query("select to_jsonb(r) as result from public.recommendation r where id=$1", [
          current.id,
        ])
      ).rows[0].result;
      assert.deepEqual(stored, updated);
    },
  );

  await scenario(
    "recommendation rename excludes itself, resolves collisions, and leaves the Form alone",
    async () => {
      const current = await recommendation(db, "Japan holiday");
      await recommendation(db, "Another holiday");
      await db.exec("set local role authenticated");
      const form = await save(db, "Current Form");
      assert.deepEqual(
        await mutate("recommendation", current.id, "trip_name", current.trip_name),
        current,
      );
      const renamed = await mutate("recommendation", current.id, "trip_name", "Another holiday");
      assert.deepEqual(renamed, { ...current, trip_name: "Another holiday (2)" });
      const storedForm = (await db.query("select json from public.form where user_id=$1", [owner]))
        .rows[0];
      assert.deepEqual(storedForm.json, form.json);
    },
  );

  await scenario(
    "invalid components and values roll back without altering the recommendation",
    async () => {
      const current = await recommendation(db, "Japan holiday");
      await db.exec("set local role authenticated");
      for (const column of [
        "id",
        "user_id",
        "created_at",
        "last_accessed_at",
        "snapshot_version",
        "unknown",
        null,
      ])
        await rejected(() => mutate("recommendation", current.id, column, 1), "22023");
      for (const [column, value] of [
        ["trip_name", " "],
        ["trip_name", null],
        ["nature_score", 11],
        ["nature_score", 2.5],
        ["nature_score", "3"],
        ["destinations", ["Japan", "Japan"]],
        ["destinations", [null]],
        ["destinations", []],
        ["departure_date", "tomorrow"],
        ["culture_and_heritage", {}],
        ["culture_and_heritage", [{}]],
      ])
        await rejected(() => mutate("recommendation", current.id, column, value), "22023");
      await rejected(
        () => mutate("recommendation", current.id, "destinations", ["Invented"]),
        "23503",
      );
      await rejected(
        () => mutate("recommendation", current.id, "return_date", "2027-01-01"),
        "23514",
      );
      const stored = (
        await db.query("select to_jsonb(r) as result from public.recommendation r where id=$1", [
          current.id,
        ])
      ).rows[0].result;
      assert.deepEqual(stored, current);
    },
  );

  await scenario(
    "saved-place components update independently and preserve their source recommendation",
    async () => {
      const source = await recommendation(db, "Japan holiday");
      await db.exec("set local role authenticated");
      const place = output.categories.culture_and_heritage[0];
      const saved = (
        await db.query("select public.save_my_place('Japan', $1::jsonb) as result", [
          JSON.stringify(place),
        ])
      ).rows[0].result;
      const moved = await mutate("saved_places", saved.id, "country", "France");
      assert.deepEqual(moved, { ...saved, country: "France" });
      const replacement = { ...place, place_name: "Updated place" };
      assert.deepEqual(await mutate("saved_places", saved.id, "place", replacement), {
        ...moved,
        place: replacement,
      });
      for (const column of ["id", "user_id", "unknown", null])
        await rejected(() => mutate("saved_places", saved.id, column, "anything"), "22023");
      await rejected(() => mutate("saved_places", saved.id, "country", "Invented"), "23503");
      await rejected(() => mutate("saved_places", saved.id, "country", null), "22023");
      await rejected(() => mutate("saved_places", saved.id, "place", {}), "22023");
      const storedSource = (
        await db.query("select to_jsonb(r) as result from public.recommendation r where id=$1", [
          source.id,
        ])
      ).rows[0].result;
      assert.deepEqual(storedSource, source);
    },
  );

  await scenario(
    "mutators require authentication and cannot change another owner's rows",
    async () => {
      const current = await recommendation(db, "Japan holiday");
      await db.exec("set local role authenticated");
      const saved = (
        await db.query("select public.save_my_place('Japan', $1::jsonb) as result", [
          JSON.stringify(output.categories.culture_and_heritage[0]),
        ])
      ).rows[0].result;
      for (const [table, id, component, value] of [
        ["recommendation", current.id, "trip_name", "Other name"],
        ["saved_places", saved.id, "country", "France"],
      ]) {
        await db.query("select set_config('request.jwt.claim.sub', $1, true)", [stranger]);
        await rejected(() => mutate(table, id, component, value), "P0002");
        await rejected(
          () => mutate(table, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", component, value),
          "P0002",
        );
        await db.query("select set_config('request.jwt.claim.sub', '', true)");
        await rejected(() => mutate(table, id, component, value), "42501");
        for (const role of ["anon", "service_role"]) {
          await db.exec(`reset role; set local role ${role}`);
          await rejected(() => mutate(table, id, component, value), "42501");
        }
        await db.exec("reset role; set local role authenticated");
      }
    },
  );
});
