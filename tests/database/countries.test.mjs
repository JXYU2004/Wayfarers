import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, migrations, owner, questionnaire } from "./support/form-database.mjs";

const countries = JSON.parse(
  await readFile(
    new URL("../../src/modules/travel-profile/countries.json", import.meta.url),
    "utf8",
  ),
);
async function database(upgrade = true) {
  const db = new PGlite();
  await db.exec(bootstrap + (upgrade ? migrations : migrations.slice(0, -1)).join("\n"));
  return db;
}
async function save(db, answers = questionnaire()) {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner]);
  return db.query("select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(answers),
  ]);
}

test("country catalogue matches autocomplete; only trusted startup can seed it", async () => {
  const db = await database();
  try {
    assert.equal(countries.length, 249);
    assert.equal(new Set(countries).size, 249);
    const listed = () => db.query("select country from public.country");
    assert.deepEqual((await listed()).rows.map((r) => r.country).sort(), [...countries].sort());
    await db.exec("select public.seed_countries(); select public.seed_countries();");
    assert.equal((await listed()).rows.length, 249);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query("select public.seed_countries()"), { code: "42501" });
      await assert.rejects(db.query("insert into public.country values ('Invented')"), {
        code: "42501",
      });
      await db.exec("reset role");
    }
    await db.exec("delete from public.country where country='Estonia'; set role service_role;");
    await db.exec("select public.seed_countries(); reset role;");
    assert.equal((await listed()).rows.length, 249);
    // Full and selective writers must succeed even when ANY catalogue insertion fails.
    await db.exec(`create function pg_temp.reject_country_insert() returns trigger language plpgsql as $$
      begin raise exception 'Profile writer attempted to insert a country'; end; $$;
      create trigger reject_country_insert before insert on public.country
      for each row execute function pg_temp.reject_country_insert();`);
    await save(db);
    await db.query(
      "select * from public.update_form_component('destinations', '[\"France\"]'::jsonb)",
    );
    await assert.rejects(save(db, questionnaire({ destinations: ["Invented"] })), {
      code: "23503",
    });
    const snapshot = (await db.query("select json from public.form")).rows;
    for (const tripName of [undefined, null, "", " \t\n", 42]) {
      await assert.rejects(save(db, questionnaire({ tripName })));
      assert.deepEqual((await db.query("select json from public.form")).rows, snapshot);
    }
    assert.equal((await listed()).rows.length, 249);
    await assert.rejects(db.query("delete from public.country where country='France'"), {
      code: "23503",
    });
  } finally {
    await db.close();
  }
});

test("upgrade preserves answers, identity and timestamps while backfilling Trip name", async () => {
  const db = await database(false);
  try {
    await save(db);
    const before = (await db.query("select * from public.form")).rows[0];
    await db.exec(migrations.at(-1));
    const after = (await db.query("select * from public.form")).rows[0];
    assert.deepEqual(after, { ...before, json: { ...before.json, tripName: "Untitled trip" } });
    assert.equal(
      (await db.query("select trip_name from public.trip")).rows[0].trip_name,
      "Untitled trip",
    );
    assert.equal(
      (await db.query("select to_regclass('public.location') as old")).rows[0].old,
      null,
    );
    await assert.rejects(db.query("update public.trip set trip_name=null"), { code: "23502" });
    await assert.rejects(db.query("update public.trip set trip_name='  '"), { code: "23514" });
  } finally {
    await db.close();
  }
});

test("unsupported legacy destinations abort the upgrade without changing schema or answers", async () => {
  const db = await database(false);
  try {
    await save(db, questionnaire({ destinations: ["Kyoto, Japan"] }));
    const before = (await db.query("select * from public.form")).rows;
    await assert.rejects(
      db.exec(migrations.at(-1)),
      /Unsupported existing destinations: Kyoto, Japan/,
    );
    await db.exec("rollback");
    assert.deepEqual((await db.query("select * from public.form")).rows, before);
    assert.equal(
      (await db.query("select location from public.location")).rows[0].location,
      "Kyoto, Japan",
    );
    assert.equal(
      (await db.query("select to_regclass('public.country') as country")).rows[0].country,
      null,
    );
  } finally {
    await db.close();
  }
});
