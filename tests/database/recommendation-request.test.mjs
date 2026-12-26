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
    "20261209030000_recommendation_requests.sql",
    "20261211000000_form_preparation_loader.sql",
  ].map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")),
);
const output = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
const workA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const workB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

async function database(t, tracking = true) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(
    bootstrap + [...migrations, ...(tracking ? additions : additions.slice(0, 3))].join("\n"),
  );
  return db;
}
async function role(db, name = "authenticated", userId = owner) {
  await db.exec(`reset role; set role ${name}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
}
async function save(db, answers = questionnaire(), userId = owner) {
  await role(db, "authenticated", userId);
  return (
    await db.query("select * from public.insert_or_update_form($1::jsonb)", [
      JSON.stringify(answers),
    ])
  ).rows[0];
}
async function pointer(db, userId = owner) {
  await role(db, "authenticated", userId);
  return (await db.query("select recommendation_request_id as id from public.form")).rows[0]?.id;
}
async function resolve(db, content = false, promptVersion = 1, userId = owner) {
  await role(db, "authenticated", userId);
  return (
    await db.query("select public.resolve_my_recommendation($1, 1, $2) as result", [
      promptVersion,
      content,
    ])
  ).rows[0].result.resolution;
}
async function record(db, requestId, status, workId, resultId = null) {
  await role(db, "service_role");
  return (
    await db.query(
      `update public.recommendation_request
    set status=$2, work_id=$3, result_id=$4 where id=$1 returning *`,
      [requestId, status, workId, resultId],
    )
  ).rows[0];
}
async function result(db, userId = owner, response = output) {
  await role(db, "service_role");
  const { tripName, departureDate, returnDate, destinations, interests } = questionnaire();
  return (
    await db.query("select public.save_recommendation($1, $2::jsonb, $3::jsonb) as result", [
      userId,
      JSON.stringify({ tripName, departureDate, returnDate, destinations, interests }),
      JSON.stringify(response),
    ])
  ).rows[0].result;
}

test("context RPC round-trips all four sample JSON responses without changing stored rows or LRU", async (t) => {
  const db = await database(t);
  let firstId;
  for (const name of ["baseline", "japan-adventure", "kyoto-relaxed", "singapore"]) {
    const response = JSON.parse(
      await readFile(
        new URL(`../../docs/stage-2/results/2026-12-07-optimised/${name}.json`, import.meta.url),
        "utf8",
      ),
    );
    const saved = await result(db, owner, response);
    firstId ??= saved.id;
    await role(db);
    const before = (
      await db.query("select to_jsonb(r) as row from public.recommendation r order by id")
    ).rows;
    const loaded = (
      await db.query("select public.read_my_recommendation_context($1) as result", [saved.id])
    ).rows[0].result;
    assert.equal(loaded.ownerId, owner);
    assert.equal(loaded.context.generationId, saved.id);
    assert.deepEqual(
      loaded.context.response,
      response,
      `${name}: reconstructed JSON must equal inserted JSON`,
    );
    const answers = questionnaire();
    assert.deepEqual(loaded.context.snapshot, {
      snapshot_version: 1,
      destinations: answers.destinations,
      departure_date: answers.departureDate,
      return_date: answers.returnDate,
      ...Object.fromEntries(
        Object.entries(answers.interests).map(([key, value]) => [
          key === "hiddenGems" ? "hidden_gems_score" : `${key}_score`,
          value,
        ]),
      ),
    });
    assert.deepEqual(
      (await db.query("select to_jsonb(r) as row from public.recommendation r order by id")).rows,
      before,
    );
  }
  // Four insertions evict the first set; context reads must not keep it alive.
  assert.equal(
    (await db.query("select public.read_my_recommendation_context($1) as result", [firstId]))
      .rows[0].result,
    null,
  );
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    0,
  );
});

test("context reads enforce owner isolation and authenticated-only execution", async (t) => {
  const db = await database(t);
  const saved = await result(db);
  await role(db, "authenticated", stranger);
  assert.equal(
    (await db.query("select public.read_my_recommendation_context($1) as result", [saved.id]))
      .rows[0].result,
    null,
  );
  assert.equal((await db.query("select id from public.recommendation")).rows.length, 0);
  await role(db, "authenticated", "");
  await assert.rejects(db.query("select public.read_my_recommendation_context($1)", [saved.id]), {
    code: "42501",
  });
  for (const name of ["anon", "service_role"]) {
    await role(db, name);
    await assert.rejects(db.query("select public.read_my_recommendation_context($1)", [saved.id]), {
      code: "42501",
    });
  }
});

test("Form loaders preserve the response, saved answers and request while recording activity", async (t) => {
  const db = await database(t);
  const saved = await save(db);
  const id = await pointer(db);
  const expected = {
    user_id: owner,
    json: saved.json,
    created_at: saved.created_at,
    updated_at: saved.updated_at,
  };
  for (const [sql, params] of [
    ["select public.load_my_form() as profile", []],
    ["select public.load_my_form_for_preparation($1) as profile", [id]],
  ]) {
    await db.exec("reset role; update public.form set last_active_at = now() - interval '1 day'");
    await role(db);
    const loaded = (await db.query(sql, params)).rows[0].profile;
    assert.deepEqual(
      {
        ...loaded,
        created_at: new Date(loaded.created_at),
        updated_at: new Date(loaded.updated_at),
      },
      expected,
    );
    assert.equal(await pointer(db), id);
    assert.equal(
      (
        await db.query(
          "select last_active_at > now() - interval '1 minute' as active from public.form",
        )
      ).rows[0].active,
      true,
    );
  }
});

test("preparation rejects a changed request and requires a non-null expected ID", async (t) => {
  const db = await database(t);
  await save(db);
  const original = (await resolve(db)).requestId;
  await save(db, questionnaire({ budget: "premium" }));
  const current = await pointer(db);
  const before = (await db.query("select to_jsonb(f) as row from public.form f")).rows;
  await assert.rejects(db.query("select public.load_my_form_for_preparation($1)", [original]), {
    code: "40001",
  });
  // A failed check rolls back the helper's activity update too.
  assert.deepEqual((await db.query("select to_jsonb(f) as row from public.form f")).rows, before);
  await assert.rejects(db.query("select public.load_my_form_for_preparation(null)"), {
    code: "22023",
  });
  const loaded = (
    await db.query("select public.load_my_form_for_preparation($1) as profile", [current])
  ).rows[0].profile;
  assert.equal(loaded.json.budget, "premium");
});

test("Form preparation remains owner-scoped and its shared helper is private", async (t) => {
  const db = await database(t);
  await save(db);
  const id = await pointer(db);
  await role(db, "authenticated", stranger);
  assert.equal((await db.query("select public.load_my_form() as profile")).rows[0].profile, null);
  assert.equal(
    (await db.query("select public.load_my_form_for_preparation($1) as profile", [id])).rows[0]
      .profile,
    null,
  );
  await save(db, questionnaire({ tripName: "Other trip" }), stranger);
  await assert.rejects(db.query("select public.load_my_form_for_preparation($1)", [id]), {
    code: "40001",
  });
  for (const name of ["anon", "authenticated", "service_role"]) {
    await role(db, name);
    await assert.rejects(db.query("select wayfarers_private.load_form_helper()"), {
      code: "42501",
    });
    if (name !== "authenticated") {
      await assert.rejects(db.query("select public.load_my_form_for_preparation($1)", [id]), {
        code: "42501",
      });
    }
  }
  for (const userId of ["", "33333333-3333-4333-8333-333333333333"]) {
    await role(db, "authenticated", userId);
    await assert.rejects(db.query("select public.load_my_form()"), { code: "42501" });
    await assert.rejects(db.query("select public.load_my_form_for_preparation($1)", [id]), {
      code: "42501",
    });
  }
});

test("full and selective saves track actual normalized changes and roll back failed saves", async (t) => {
  const db = await database(t);
  const answers = questionnaire({ budget: "budget" });
  const first = await save(db, answers);
  const id = await pointer(db);
  const reordered = Object.fromEntries(Object.entries(answers).reverse());
  const unchanged = await save(db, {
    ...reordered,
    styleNotes: `\u00a0${answers.styleNotes}\n`,
    user_id: stranger,
    recommendation_request_id: workA,
  });
  assert.notEqual(first.form_id, unchanged.form_id);
  assert.equal(await pointer(db), id);
  assert.deepEqual(
    Object.keys(unchanged).sort(),
    ["form_id", "user_id", "json", "created_at", "updated_at"].sort(),
  );
  await db.query("select * from public.update_form_component('styleNotes', $1::jsonb)", [
    JSON.stringify(answers.styleNotes),
  ]);
  assert.equal(await pointer(db), id);
  await db.query("select * from public.update_form_component('budget', '\"premium\"')");
  const changed = await pointer(db);
  assert.notEqual(changed, id);
  const before = (await db.query("select to_jsonb(f) as row from public.form f")).rows;
  const count = (await db.query("select count(*) from public.recommendation_request")).rows[0]
    .count;
  await assert.rejects(save(db, questionnaire({ budget: "invalid" })));
  assert.deepEqual((await db.query("select to_jsonb(f) as row from public.form f")).rows, before);
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    count,
  );
  // A component failure after the JSON trigger must roll back its new request too.
  await db.exec("reset role; delete from public.practical_preference");
  await role(db);
  await assert.rejects(
    db.query("select * from public.update_form_component('budget', '\"luxury\"')"),
    /incomplete/,
  );
  assert.equal(await pointer(db), changed);
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    count,
  );
  await save(
    db,
    questionnaire({ budget: "premium", topInterests: [...answers.topInterests].reverse() }),
  );
  assert.notEqual(await pointer(db), changed);
});

test("late completion belongs to its original request and cannot resolve a newer saved change", async (t) => {
  const db = await database(t);
  await save(db);
  const original = await pointer(db);
  await record(db, original, "in-progress", workA);
  await save(db, questionnaire({ budget: "premium" }));
  const current = await pointer(db);
  const completed = await result(db);
  await record(db, original, "completed", workA, completed.id);
  assert.deepEqual(await resolve(db), { kind: "generation-required", requestId: current });
  assert.notEqual(current, original);
  assert.equal(
    (await db.query("select result_id from public.recommendation_request where id=$1", [original]))
      .rows[0].result_id,
    completed.id,
  );
});

test("A to B to A requests C and only the current request's result can resolve it", async (t) => {
  const db = await database(t);
  const economic = questionnaire({ budget: "budget" });
  await save(db, economic);
  const a = await pointer(db);
  await record(db, a, "in-progress", workA);
  assert.deepEqual(await resolve(db), { kind: "in-progress", requestId: a, workId: workA });
  const setA = await result(db);
  await record(db, a, "completed", workA, setA.id);
  await role(db);
  const before = (
    await db.query("select last_accessed_at::text as time from public.recommendation")
  ).rows[0].time;
  assert.equal((await resolve(db)).kind, "ready");
  assert.equal(
    (await db.query("select last_accessed_at::text as time from public.recommendation")).rows[0]
      .time,
    before,
  );
  const displayed = await resolve(db, true);
  assert.equal(displayed.recommendation.id, setA.id);
  assert.deepEqual(displayed.recommendation.response, output);
  assert.notEqual(
    (await db.query("select last_accessed_at::text as time from public.recommendation")).rows[0]
      .time,
    before,
  );
  assert.deepEqual(await resolve(db, false, 2), { kind: "generation-required", requestId: a });
  await save(db, { ...economic, budget: "premium" });
  const b = await pointer(db);
  await record(db, b, "in-progress", workB);
  const setB = await result(db);
  await record(db, b, "completed", workB, setB.id);
  await save(db, economic);
  const c = await pointer(db);
  assert.equal(new Set([a, b, c]).size, 3);
  assert.deepEqual(await resolve(db), { kind: "generation-required", requestId: c });
  const latest = (await db.query("select public.read_my_latest_recommendation(false) as result"))
    .rows[0].result;
  assert.equal(latest.recommendation.id, setB.id);
  await save(db, economic);
  assert.equal(await pointer(db), c);
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    3,
  );
});

test("existing Stage 1 Forms get one initial pointer without changing answers or timestamps", async (t) => {
  const db = await database(t, false);
  const existing = await save(db);
  await db.exec("reset role");
  await db.exec(additions[3]);
  assert.equal(await pointer(db), null);
  assert.deepEqual(await resolve(db, false, 1, stranger), { kind: "missing-profile" });
  const initial = await resolve(db);
  assert.equal(initial.kind, "generation-required");
  assert.deepEqual(await resolve(db), initial);
  assert.equal(await pointer(db), initial.requestId);
  const saved = (await db.query("select json, created_at, updated_at from public.form")).rows[0];
  assert.deepEqual(saved.json, existing.json);
  assert.equal(saved.created_at.toISOString(), new Date(existing.created_at).toISOString());
  assert.equal(saved.updated_at.toISOString(), new Date(existing.updated_at).toISOString());
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    1,
  );
  assert.equal(
    (
      await db.query(`select count(*) from information_schema.columns
    where table_schema='public' and table_name='recommendation_request' and data_type in ('json','jsonb')`)
    ).rows[0].count,
    0,
  );
});

test("lifecycle updates are trusted, owner-bound and idempotent; eviction preserves requests", async (t) => {
  const db = await database(t);
  await save(db);
  const id = await pointer(db);
  await assert.rejects(
    db.query("update public.recommendation_request set status='in-progress', work_id=$1", [workA]),
    /permission denied/,
  );
  await record(db, id, "in-progress", workA);
  const foreignResult = await result(db, stranger);
  await assert.rejects(
    record(db, id, "completed", workA, foreignResult.id),
    /belong to this owner/,
  );
  await record(db, id, "failed", workA);
  await record(db, id, "in-progress", workB);
  const ownResult = await result(db);
  await assert.rejects(
    record(db, id, "completed", workA, ownResult.id),
    /match its in-progress work/,
  );
  await record(db, id, "completed", workB, ownResult.id);
  await record(db, id, "completed", workB, ownResult.id);
  await role(db, "authenticated", stranger);
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request")).rows[0].count,
    0,
  );
  await save(db, questionnaire(), stranger);
  const foreignRequest = await pointer(db, stranger);
  await db.exec("reset role");
  await assert.rejects(
    db.query("update public.form set recommendation_request_id=$1 where user_id=$2", [
      foreignRequest,
      owner,
    ]),
    /foreign key/,
  );
  // Three later sets evict this payload, but do not delete its lifecycle row.
  for (let i = 0; i < 3; i++) await result(db);
  await role(db);
  const request = (await db.query("select * from public.recommendation_request where id=$1", [id]))
    .rows[0];
  assert.equal(request.status, "completed");
  assert.equal(request.result_id, null);
  assert.deepEqual(await resolve(db), { kind: "generation-required", requestId: id });
  await db.exec("reset role");
  await db.query("delete from auth.users where id=$1", [owner]);
  assert.equal(
    (await db.query("select count(*) from public.recommendation_request where user_id=$1", [owner]))
      .rows[0].count,
    0,
  );
});
