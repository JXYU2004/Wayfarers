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
    "20261213000000_recommendation_generation.sql",
  ].map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")),
);
const output = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);
const snapshot = (answers = questionnaire()) => {
  const { tripName, departureDate, returnDate, destinations, interests } = answers;
  return { tripName, departureDate, returnDate, destinations, interests };
};
async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + [...migrations, ...additions].join("\n"));
  return db;
}
async function role(db, name = "service_role", user = owner) {
  await db.exec(`reset role; set role ${name}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
}
async function save(db, answers = questionnaire(), user = owner) {
  await role(db, "authenticated", user);
  await db.query("select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(answers),
  ]);
  return (await db.query("select recommendation_request_id as id from public.form")).rows[0].id;
}
async function admit(db, id, tokens = 900, user = owner, prompt = 1) {
  await role(db, "service_role", user);
  return (
    await db.query("select public.admit_recommendation_generation($1,$2,$3, $4,1) as result", [
      user,
      id,
      tokens + 4096,
      prompt,
    ])
  ).rows[0].result;
}
async function finish(
  db,
  id,
  attempt,
  { response = output, used = 1500, answers = questionnaire(), user = owner, refund = true } = {},
) {
  await role(db, "service_role", user);
  const result = (
    await db.query(
      "select public.finalize_recommendation_generation($1,$2,$3,$4::jsonb,$5::jsonb) as result",
      [
        user,
        id,
        attempt.workId,
        JSON.stringify(snapshot(answers)),
        response === null ? null : JSON.stringify(response),
      ],
    )
  ).rows[0].result;
  if (refund && used !== null && result.kind !== "already-finalized") {
    const difference = Math.max(0, attempt.reservedTokens - used);
    await db.query("select public.refund_recommendation_tokens($1,$2,$3)", [
      user,
      attempt.resetAt,
      difference,
    ]);
  }
  return result;
}
async function state(db, user = owner) {
  await db.exec("reset role");
  return {
    quota: (await db.query("select * from public.ai_token_quota where user_id=$1", [user])).rows[0],
    requests: (
      await db.query(
        "select * from public.recommendation_request where user_id=$1 order by created_at",
        [user],
      )
    ).rows,
    results: (
      await db.query("select * from public.recommendation where user_id=$1 order by created_at", [
        user,
      ])
    ).rows,
  };
}

test("admission reserves once; winning completion permits one explicit TypeScript-calculated refund", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  assert.equal(attempt.kind, "admitted");
  assert.equal(attempt.reservedTokens, 4996);
  const reserved = await state(db);
  assert.equal(reserved.quota.tokens_left, 25004);
  assert.equal(reserved.requests[0].status, "in-progress");
  assert.equal(reserved.results.length, 0);
  assert.equal((await admit(db, id)).kind, "existing-work");
  assert.equal((await state(db)).quota.tokens_left, 25004);
  const completed = await finish(db, id, attempt);
  assert.equal(completed.kind, "completed");
  assert.deepEqual(completed.recommendation.response, output);
  const settled = await state(db);
  assert.equal(settled.quota.tokens_left, 28500);
  assert.equal(settled.requests[0].result_id, completed.recommendation.id);
  assert.equal(settled.results[0].nature_score, questionnaire().interests.nature);
  assert.deepEqual(settled.results[0].destinations, questionnaire().destinations);
  assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
  assert.deepEqual(await state(db), settled);
  assert.equal((await admit(db, id)).kind, "existing-work");
});

test("stale/foreign pointers and browser callers cannot reserve or finalize", async (t) => {
  const db = await database(t);
  const old = await save(db);
  const current = await save(db, questionnaire({ budget: "premium" }));
  assert.equal((await admit(db, old)).kind, "request-changed");
  await save(db, questionnaire(), stranger);
  assert.equal((await admit(db, current, 900, stranger)).kind, "request-changed");
  assert.equal((await state(db)).quota, undefined);
  for (const name of ["anon", "authenticated"]) {
    await role(db, name);
    await assert.rejects(
      db.query("select public.admit_recommendation_generation($1,$2,4996,1,1)", [owner, current]),
      /permission denied/i,
    );
    await assert.rejects(
      db.query("select public.clear_interrupted_recommendation_work()"),
      /permission denied/i,
    );
    await assert.rejects(
      db.query("select public.refund_recommendation_tokens($1,now(),100)", [owner]),
      /permission denied/i,
    );
    await assert.rejects(
      db.query("select public.finalize_recommendation_generation($1,$2,$2,null,null)", [
        owner,
        current,
      ]),
      /permission denied/i,
    );
  }
});

test("finalization does not refund; the separate refund changes only the original period balance", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  await finish(db, id, attempt, { refund: false });
  const before = await state(db);
  assert.equal(before.quota.tokens_left, 25004);
  assert.equal(before.requests[0].status, "completed");
  await role(db);
  await db.query("select public.refund_recommendation_tokens($1,$2,$3)", [
    owner,
    attempt.resetAt,
    attempt.reservedTokens + 1,
  ]);
  assert.equal((await state(db)).quota.tokens_left, 25004);
  const difference = attempt.reservedTokens - 1500;
  await role(db);
  await db.query("select public.refund_recommendation_tokens($1,$2,$3)", [
    owner,
    attempt.resetAt,
    difference,
  ]);
  const after = await state(db);
  assert.equal(after.quota.tokens_left, 28500);
  assert.deepEqual(after.requests, before.requests);
  assert.deepEqual(after.results, before.results);
});

test("insufficient allowance leaves no claim; first period starts only on admission", async (t) => {
  const db = await database(t);
  const id = await save(db);
  assert.deepEqual(await admit(db, id, 30000), { kind: "allowance-exhausted", resetAt: null });
  let current = await state(db);
  assert.equal(current.quota.reset_at, null);
  assert.equal(current.quota.tokens_left, 30000);
  assert.equal(current.requests[0].status, "generation-required");
  const attempt = await admit(db, id);
  await finish(db, id, attempt, { response: null, used: null });
  await db.exec("reset role; update public.ai_token_quota set tokens_left=4500");
  const denied = await admit(db, id);
  assert.equal(denied.kind, "allowance-exhausted");
  assert.equal(Date.parse(denied.resetAt), Date.parse(attempt.resetAt));
  current = await state(db);
  assert.equal(current.quota.tokens_left, 4500);
  assert.equal(current.requests[0].status, "failed");
});

test("period rollover stays anchored across skipped weeks and never accumulates allowance", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const first = await admit(db, id);
  await finish(db, id, first, { response: null, used: null });
  await db.exec(
    "reset role; update public.ai_token_quota set reset_at=clock_timestamp()-interval '400 hours', tokens_left=100",
  );
  const before = (await state(db)).quota.reset_at;
  const next = await admit(db, id);
  assert.equal(next.kind, "admitted");
  assert.equal(Date.parse(next.resetAt) - new Date(before).getTime(), 3 * 168 * 3600000);
  assert.equal((await state(db)).quota.tokens_left, 25004);
});

test("invalid saves roll back result insertion, eviction, status and refund; failure still charges known usage", async (t) => {
  const db = await database(t);
  const id = await save(db);
  await role(db);
  for (let i = 0; i < 3; i++)
    await db.query("select public.save_recommendation($1,$2::jsonb,$3::jsonb)", [
      owner,
      JSON.stringify(snapshot()),
      JSON.stringify(output),
    ]);
  const attempt = await admit(db, id);
  const before = await state(db);
  await assert.rejects(finish(db, id, attempt, { response: {} }));
  assert.deepEqual(await state(db), before);
  assert.deepEqual(await finish(db, id, attempt, { response: null, used: 1700 }), {
    kind: "failed",
  });
  const after = await state(db);
  assert.equal(after.quota.tokens_left, 28300);
  assert.equal(after.requests[0].status, "failed");
  assert.deepEqual(after.results, before.results);
});

test("saving a newer Form does not relabel older work; A to B to A admits three distinct generations", async (t) => {
  const db = await database(t);
  const a = await save(db);
  const attemptA = await admit(db, a);
  const b = await save(db, questionnaire({ budget: "premium" }));
  const attemptB = await admit(db, b);
  await finish(db, a, attemptA);
  await finish(db, b, attemptB, { answers: questionnaire({ budget: "premium" }) });
  const c = await save(db);
  assert.equal(new Set([a, b, c]).size, 3);
  const attemptC = await admit(db, c);
  assert.equal(attemptC.kind, "admitted");
  await finish(db, c, attemptC);
  const current = await state(db);
  assert.equal(current.quota.tokens_left, 25500);
  assert.equal(current.results.length, 3);
  assert.ok(current.requests.every((r) => r.status === "completed"));
  const d = await save(db, questionnaire({ styleNotes: "A different pace" }));
  await finish(db, d, await admit(db, d));
  assert.equal((await state(db)).results.length, 3);
});

test("late settlement cannot refund a newer period, and old versions cannot claim", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id, 900, owner, 2);
  await db.exec(
    "reset role; update public.ai_token_quota set reset_at=reset_at+interval '168 hours', tokens_left=24000",
  );
  await finish(db, id, attempt);
  assert.equal((await state(db)).quota.tokens_left, 24000);
  assert.equal((await admit(db, id, 900, owner, 1)).kind, "request-changed");
});

test("startup cleanup retains charges, permits retry and rejects late/repeated finalization", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  await role(db);
  assert.equal(
    Number(
      (await db.query("select public.clear_interrupted_recommendation_work() as n")).rows[0].n,
    ),
    1,
  );
  let current = await state(db);
  assert.equal(current.requests[0].status, "failed");
  assert.equal(current.quota.tokens_left, 25004);
  const retry = await admit(db, id);
  assert.notEqual(retry.workId, attempt.workId);
  assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
  current = await state(db);
  assert.equal(current.requests[0].work_id, retry.workId);
  assert.equal(current.quota.tokens_left, 20008);
  await finish(db, id, retry, { response: null, used: null });
  await role(db);
  assert.equal(
    Number(
      (await db.query("select public.clear_interrupted_recommendation_work() as n")).rows[0].n,
    ),
    0,
  );
});
