import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

const additions = await Promise.all(
  [
    "20261209000000_ai_token_quota.sql",
    "20261209010000_recommendation_storage.sql",
    "20261209020000_recommendation_reads.sql",
    "20261209030000_recommendation_requests.sql",
    "20261210000000_trip_name_uniqueness.sql",
    "20261211000000_form_preparation_loader.sql",
    "20261213000000_recommendation_generation.sql",
    "20261214000000_saved_form_request_identity.sql",
    "20261218000000_recommendation_save_blocking.sql",
    "20261223010000_saved_place_occurrences.sql",
    "20261226000000_recommendation_generation_expiry.sql",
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
async function database(t, expiry = true) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(
    bootstrap + [...migrations, ...(expiry ? additions : additions.slice(0, -1))].join("\n"),
  );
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
  return (
    await db.query("select recommendation_request_id as id from public.form where user_id=$1", [
      user,
    ])
  ).rows[0].id;
}
async function admit(db, id, tokens = 900, user = owner, prompt = 1, retryWork = null) {
  await role(db, "service_role", user);
  return (
    await db.query("select public.admit_recommendation_generation($1,$2,$3,$4,1,$5) as result", [
      user,
      id,
      tokens + 4096,
      prompt,
      retryWork,
    ])
  ).rows[0].result;
}
async function finish(
  db,
  id,
  attempt,
  { response = output, used = 1500, answers, user = owner, refund = true } = {},
) {
  // Mirror generation's validated saved Form, including a trip name resolved by the factory.
  await db.exec("reset role");
  answers ??=
    (await db.query("select json from public.form where user_id=$1", [user])).rows[0]?.json ??
    questionnaire();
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

async function cancel(db, id, attempt, user = owner) {
  await role(db);
  return (
    await db.query("select public.cancel_recommendation_generation($1,$2,$3) as cancelled", [
      user,
      id,
      attempt.workId,
    ])
  ).rows[0].cancelled;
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
      db.query("select public.cancel_recommendation_generation($1,$2,$3)", [
        owner,
        current,
        current,
      ]),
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
      JSON.stringify(snapshot(questionnaire({ tripName: `Retained ${i}` }))),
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

test("completed A to B to A admits three distinct generations and keeps the LRU cap", async (t) => {
  const db = await database(t);
  const a = await save(db);
  const attemptA = await admit(db, a);
  await finish(db, a, attemptA);
  const b = await save(db, questionnaire({ budget: "premium" }));
  const attemptB = await admit(db, b);
  await finish(db, b, attemptB);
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

test("in-progress work blocks full, component and unchanged saves without changing saved data", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  const before = await state(db);
  async function savedData() {
    await db.exec("reset role");
    return Promise.all(
      ["form", ...detailTables].map(
        async (table) => (await db.query(`select * from public.${table} order by form_id`)).rows,
      ),
    );
  }
  const original = await savedData();
  for (const answers of [questionnaire(), questionnaire({ budget: "premium" })])
    await assert.rejects(save(db, answers), { code: "WF001" });
  for (const budget of ["midrange", "premium"]) {
    await role(db, "authenticated");
    await assert.rejects(
      db.query("select * from public.update_form_component('budget',$1::jsonb)", [
        JSON.stringify(budget),
      ]),
      { code: "WF001" },
    );
  }
  assert.deepEqual(await savedData(), original);
  assert.deepEqual(await state(db), before);
  await finish(db, id, attempt, { response: null, used: null });
  assert.notEqual(await save(db, questionnaire({ budget: "premium" })), id);
});

test("an older in-progress request blocks its owner even when the Form points elsewhere", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  // Emulate overlapping work retained from before save blocking was introduced.
  await db.exec("reset role");
  const newer = (
    await db.query("insert into public.recommendation_request(user_id) values ($1) returning id", [
      owner,
    ])
  ).rows[0].id;
  await db.query("update public.form set recommendation_request_id=$1 where user_id=$2", [
    newer,
    owner,
  ]);
  await assert.rejects(save(db), { code: "WF001" });
  assert.ok(await save(db, questionnaire(), stranger));
  assert.equal(await cancel(db, id, attempt), true);
  assert.equal(await save(db), newer);
});

test("cancellation keeps charges and retained results, rejects stale IDs and releases saving", async (t) => {
  const db = await database(t);
  const first = await save(db);
  await finish(db, first, await admit(db, first));
  const id = await save(db, questionnaire({ tripName: "Trip to cancel" }));
  const attempt = await admit(db, id);
  const before = await state(db);
  assert.equal(await cancel(db, id, attempt, stranger), false);
  assert.equal(await cancel(db, first, attempt), false);
  assert.equal(await cancel(db, id, { workId: first }), false);
  assert.deepEqual(await state(db), before);
  assert.equal(await cancel(db, id, attempt), true);
  const cancelled = await state(db);
  assert.equal(cancelled.requests[1].status, "cancelled");
  assert.deepEqual(cancelled.quota, before.quota);
  assert.deepEqual(cancelled.results, before.results);
  assert.equal(await cancel(db, id, attempt), false);
  assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
  assert.deepEqual(await state(db), cancelled);

  assert.deepEqual(await admit(db, id), {
    kind: "cancelled",
    requestId: id,
    workId: attempt.workId,
  });
  const retry = await admit(db, id, 900, owner, 1, attempt.workId);
  assert.notEqual(retry.workId, attempt.workId);
  assert.equal(await cancel(db, id, attempt), false);
  assert.equal((await state(db)).requests[1].work_id, retry.workId);
  assert.equal(await cancel(db, id, retry), true);
  const next = await save(db, questionnaire({ budget: "premium" }));
  const completed = await admit(db, next);
  await finish(db, next, completed);
  assert.equal(await cancel(db, next, completed), false);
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

test("cancellation survives resolution, version changes, unchanged saves and startup cleanup", async (t) => {
  const db = await database(t);
  const answers = questionnaire();
  const id = await save(db, answers);
  const attempt = await admit(db, id);
  await cancel(db, id, attempt);
  const before = await state(db);
  for (const loadContent of [false, true]) {
    await role(db, "authenticated");
    const { rows } = await db.query("select public.resolve_my_recommendation(2,2,$1) as result", [
      loadContent,
    ]);
    assert.deepEqual(rows[0].result, {
      ownerId: owner,
      resolution: { kind: "cancelled", requestId: id, workId: attempt.workId },
    });
  }
  assert.deepEqual(await admit(db, id, 900, owner, 2), {
    kind: "cancelled",
    requestId: id,
    workId: attempt.workId,
  });
  await role(db);
  assert.equal(
    Number(
      (await db.query("select public.clear_interrupted_recommendation_work() as n")).rows[0].n,
    ),
    0,
  );
  assert.equal(await save(db, answers), id);
  await role(db, "authenticated");
  await db.query("select * from public.update_form_component('budget',$1::jsonb)", [
    JSON.stringify(answers.budget),
  ]);
  assert.deepEqual(await state(db), before);

  const next = await save(db, questionnaire({ budget: "premium" }));
  assert.notEqual(next, id);
  assert.equal((await admit(db, id, 900, owner, 1, attempt.workId)).kind, "request-changed");
  assert.equal((await admit(db, next, 900, owner, 1, attempt.workId)).kind, "request-changed");
  assert.equal((await admit(db, next)).kind, "admitted");
});

test("only the exact explicit retry can reserve again; quota refusal keeps cancellation", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  await cancel(db, id, attempt);
  const before = await state(db);
  assert.equal((await admit(db, id, 900, owner, 1, id)).kind, "cancelled");
  const denied = await admit(db, id, 30000, owner, 1, attempt.workId);
  assert.equal(denied.kind, "allowance-exhausted");
  assert.deepEqual(await state(db), before);
  const retry = await admit(db, id, 900, owner, 2, attempt.workId);
  assert.equal(retry.kind, "admitted");
  assert.notEqual(retry.workId, attempt.workId);
  assert.equal((await admit(db, id, 900, owner, 2, attempt.workId)).kind, "existing-work");
  assert.equal(
    (await state(db)).quota.tokens_left,
    before.quota.tokens_left - retry.reservedTokens,
  );
  assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
  await finish(db, id, retry, { response: null, used: null });
  assert.equal((await admit(db, id, 900, owner, 2, attempt.workId)).kind, "request-changed");
  // Genuine failure retains the existing automatic-generation policy.
  await role(db, "authenticated");
  const { rows } = await db.query("select public.resolve_my_recommendation(2,1) as result");
  assert.equal(rows[0].result.resolution.kind, "generation-required");
  assert.equal((await admit(db, id, 900, owner, 2)).kind, "admitted");
});

test("expiry recovery retains charges, permits retry and rejects late/repeated finalization", async (t) => {
  const db = await database(t);
  const id = await save(db);
  const attempt = await admit(db, id);
  await role(db);
  assert.equal(
    Number(
      (await db.query("select public.clear_interrupted_recommendation_work() as n")).rows[0].n,
    ),
    0,
  );
  assert.equal((await state(db)).requests[0].status, "in-progress");
  await expire(db);
  await role(db, "authenticated");
  const resolved = await db.query("select public.resolve_my_recommendation(1,1) as result");
  assert.equal(resolved.rows[0].result.resolution.kind, "generation-required");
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

// Trusted disposable setup only; production callers cannot change an attempt deadline.
async function expire(db, user = owner) {
  await db.exec(
    "reset role; alter table public.recommendation_request disable trigger guard_recommendation_request",
  );
  await db.query(
    "update public.recommendation_request set work_expires_at=clock_timestamp() where user_id=$1 and status='in-progress'",
    [user],
  );
  await db.exec(
    "alter table public.recommendation_request enable trigger guard_recommendation_request",
  );
}

test("expiry is owner-scoped and immutable; upgrading gives active legacy work a grace period", async (t) => {
  const db = await database(t, false);
  const id = await save(db);
  const attempt = await admit(db, id);
  const other = await save(db, questionnaire(), stranger);
  await admit(db, other, 900, stranger);
  await db.exec("reset role");
  await db.exec(additions.at(-1));
  const before = await state(db);
  const lifetime = (
    await db.query(
      "select extract(epoch from (work_expires_at-clock_timestamp())) as seconds from public.recommendation_request where id=$1",
      [id],
    )
  ).rows[0].seconds;
  // Read the authoritative literal exports; fail if a future budget outgrows expiry.
  const route = await readFile(
    new URL("../../src/app/api/recommendations/generate/route.ts", import.meta.url),
    "utf8",
  );
  const browser = await readFile(
    new URL("../../src/modules/recommendations/generation-http-contract.ts", import.meta.url),
    "utf8",
  );
  const routeSeconds = Number(
    route.match(/export const maxDuration = ([\d_]+)/)[1].replaceAll("_", ""),
  );
  const browserSeconds =
    Number(
      browser
        .match(/export const recommendationGenerationRequestTimeoutMs = ([\d_]+)/)[1]
        .replaceAll("_", ""),
    ) / 1000;
  assert.ok(Number(lifetime) > Math.max(routeSeconds, browserSeconds) && Number(lifetime) <= 240);
  assert.equal(before.requests[0].work_id, attempt.workId);
  assert.equal(before.quota.tokens_left, 25004);
  await assert.rejects(
    db.query(
      "update public.recommendation_request set work_expires_at=work_expires_at+interval '1 minute' where id=$1",
      [id],
    ),
    /expiry is immutable/,
  );
  await expire(db);
  await expire(db, stranger);
  await role(db, "authenticated");
  await assert.rejects(
    db.query("select wayfarers_private.expire_recommendation_work($1)", [stranger]),
    /permission denied/,
  );
  await db.query("select public.resolve_my_recommendation(1,1)");
  assert.equal((await state(db)).requests[0].status, "failed");
  assert.equal((await state(db, stranger)).requests[0].status, "in-progress");
  assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
  assert.equal((await state(db)).results.length, 0);
});

test("expired work unblocks saves and admission, rejects completion and is not cancelled", async (t) => {
  const db = await database(t);
  for (const action of ["save", "component", "admit", "finish", "cancel"]) {
    await t.test(action, async () => {
      await db.exec("reset role; begin");
      try {
        const id = await save(db);
        const attempt = await admit(db, id);
        await expire(db);
        if (action === "save") assert.equal(await save(db), id);
        if (action === "component") {
          await role(db, "authenticated");
          await db.query("select public.update_form_component('budget','\"premium\"'::jsonb)");
        }
        if (action === "admit") {
          const retry = await admit(db, id);
          assert.notEqual(retry.workId, attempt.workId);
          assert.ok((await state(db)).requests[0].work_expires_at > new Date());
        }
        if (action === "finish")
          assert.equal((await finish(db, id, attempt)).kind, "already-finalized");
        if (action === "cancel") assert.equal(await cancel(db, id, attempt), false);
        const after = await state(db);
        assert.equal(
          after.requests.find((r) => r.id === id).status,
          action === "admit" ? "in-progress" : "failed",
        );
        assert.equal(after.quota.tokens_left, action === "admit" ? 20008 : 25004);
        assert.equal(after.results.length, 0);
      } finally {
        await db.exec("rollback; reset role");
      }
    });
  }
});
