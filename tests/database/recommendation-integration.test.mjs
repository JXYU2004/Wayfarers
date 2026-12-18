import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, owner, stranger, questionnaire } from "./support/form-database.mjs";

const directory = new URL("../../supabase/migrations/", import.meta.url);
const chain = await Promise.all(
  (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFile(new URL(name, directory), "utf8")),
);
const output = JSON.parse(
  await readFile(
    new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
    "utf8",
  ),
);

test("Stage 2 naming and Stage 2.5 generation with the complete migration chain", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + chain.join("\n"));

  async function scenario(name, run) {
    await t.test(name, async () => {
      await db.exec("begin");
      try {
        await run();
      } finally {
        await db.exec("rollback; reset role");
      }
    });
  }
  async function role(name = "authenticated", user = owner) {
    await db.exec(`reset role; set role ${name}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
  }
  async function value(sql, args = []) {
    return (await db.query(sql, args)).rows[0].result;
  }
  async function save(answers = questionnaire()) {
    await role();
    await db.query("select * from public.insert_or_update_form($1::jsonb)", [
      JSON.stringify(answers),
    ]);
    return (
      await db.query("select json as answers, recommendation_request_id as id from public.form")
    ).rows[0];
  }
  async function admit(form) {
    await role("service_role");
    return value("select public.admit_recommendation_generation($1,$2,4996,1,1) as result", [
      owner,
      form.id,
    ]);
  }
  async function finish(form, attempt, response = output) {
    await role("service_role");
    const { tripName, departureDate, returnDate, destinations, interests } = form.answers;
    return value(
      "select public.finalize_recommendation_generation($1,$2,$3,$4::jsonb,$5::jsonb) as result",
      [
        owner,
        form.id,
        attempt.workId,
        JSON.stringify({ tripName, departureDate, returnDate, destinations, interests }),
        response === null ? null : JSON.stringify(response),
      ],
    );
  }
  async function refund(attempt, used = 1500) {
    await role("service_role");
    await db.query("select public.refund_recommendation_tokens($1,$2,$3)", [
      owner,
      attempt.resetAt,
      attempt.reservedTokens - used,
    ]);
  }
  async function complete(form) {
    const attempt = await admit(form);
    assert.equal(attempt.kind, "admitted");
    const result = await finish(form, attempt);
    assert.equal(result.kind, "completed");
    await refund(attempt);
    return result.recommendation;
  }
  async function rejected(run, code) {
    await db.exec("savepoint expected_failure");
    await assert.rejects(run, { code });
    await db.exec("rollback to savepoint expected_failure");
  }

  await scenario(
    "request identity follows canonical saved answers after name resolution",
    async () => {
      const first = await save();
      await complete(first);
      const renamed = await save(first.answers);
      assert.equal(renamed.answers.tripName, "Spring holiday (2)");
      assert.notEqual(renamed.id, first.id, "a changed saved name must not reuse completed work");
      const repeated = await save(first.answers);
      assert.deepEqual(repeated.answers, renamed.answers);
      assert.equal(
        repeated.id,
        renamed.id,
        "the same canonical saved answers must reuse their request",
      );
      const resolution = await value(
        "select public.resolve_my_recommendation(1,1,false) as result",
      );
      assert.equal(resolution.resolution.kind, "generation-required");
      assert.equal(resolution.resolution.requestId, renamed.id);
      assert.equal(
        (await db.query("select trip_name from public.trip")).rows[0].trip_name,
        renamed.answers.tripName,
      );
    },
  );

  await scenario(
    "unchanged normalized saves and component edits share the same change rules",
    async () => {
      const first = await save();
      const same = await save({ ...first.answers, styleNotes: `  ${first.answers.styleNotes}  ` });
      assert.equal(same.id, first.id);
      await db.query("select * from public.update_form_component('budget', $1::jsonb)", [
        JSON.stringify("premium"),
      ]);
      const changed = (await db.query("select recommendation_request_id as id from public.form"))
        .rows[0];
      assert.notEqual(changed.id, first.id);
      await db.query("select * from public.update_form_component('budget', $1::jsonb)", [
        JSON.stringify("premium"),
      ]);
      assert.equal(
        (await db.query("select recommendation_request_id as id from public.form")).rows[0].id,
        changed.id,
      );
      await rejected(() => save({ ...first.answers, destinations: ["Invalid country"] }), "23503");
      assert.equal(
        (await db.query("select recommendation_request_id as id from public.form")).rows[0].id,
        changed.id,
      );
    },
  );

  await scenario(
    "generation, newest reads, LRU eviction and independent bookmarks coexist",
    async () => {
      const forms = [];
      const results = [];
      for (let i = 0; i < 3; i++) {
        forms.push(await save(questionnaire({ tripName: `Trip ${i}` })));
        results.push(await complete(forms[i]));
      }
      await role();
      const place = output.categories.nature_and_scenery[0];
      const bookmark = await value("select public.save_my_place('Japan',$1::jsonb) as result", [
        JSON.stringify(place),
      ]);
      await value("select public.load_my_recommendation($1) as result", [results[0].id]);
      assert.equal(
        (await value("select public.read_my_latest_recommendation(false) as result")).recommendation
          .id,
        results[2].id,
      );
      const current = await save(questionnaire({ tripName: "Trip 3" }));
      const newest = await complete(current);
      await role();
      assert.equal(
        (await value("select public.resolve_my_recommendation(1,1,true) as result")).resolution
          .recommendation.id,
        newest.id,
      );
      assert.equal(
        (await db.query("select count(*)::int as result from public.recommendation")).rows[0]
          .result,
        3,
      );
      assert.equal(
        await value("select public.load_my_recommendation($1) as result", [results[1].id]),
        null,
      );
      assert.deepEqual(
        (
          await db.query("select status,result_id from public.recommendation_request where id=$1", [
            forms[1].id,
          ])
        ).rows[0],
        { status: "completed", result_id: null },
      );
      assert.deepEqual(
        await value("select place as result from public.saved_places where id=$1", [bookmark.id]),
        place,
      );
      await rejected(
        () =>
          db.query("select public.update_recommendation_component($1,'destinations',$2::jsonb)", [
            newest.id,
            '["Italy"]',
          ]),
        "22023",
      );
      await db.query("select public.update_recommendation_component($1,'trip_name',$2::jsonb)", [
        newest.id,
        '"Renamed display"',
      ]);
      assert.equal(
        (await value("select public.resolve_my_recommendation(1,1,false) as result")).resolution
          .recommendation.tripName,
        "Renamed display",
      );
      assert.equal(
        (await db.query("select json from public.form")).rows[0].json.tripName,
        "Trip 3",
      );
      await db.exec("reset role");
      assert.equal(await value("select tokens_left as result from public.ai_token_quota"), 24000);
      await role("authenticated", stranger);
      assert.equal(
        await value("select public.load_my_recommendation($1) as result", [newest.id]),
        null,
      );
      assert.equal(
        await value("select public.delete_my_saved_place($1) as result", [bookmark.id]),
        false,
      );
    },
  );

  await scenario(
    "recommendation rename collisions roll back results and allow charged failure settlement",
    async () => {
      const first = await save();
      const attemptA = await admit(first);
      const resultA = await finish(first, attemptA);
      await refund(attemptA);
      const second = await save(questionnaire({ budget: "premium" }));
      const attemptB = await admit(second);
      // Another Form save is blocked, but an existing result can still be renamed.
      await role();
      await db.query("select public.update_recommendation_component($1,'trip_name',$2::jsonb)", [
        resultA.recommendation.id,
        JSON.stringify(second.answers.tripName),
      ]);
      await rejected(() => finish(second, attemptB), "23505");
      await role();
      assert.equal(await value("select count(*)::int as result from public.recommendation"), 1);
      assert.equal(
        await value("select status as result from public.recommendation_request where id=$1", [
          second.id,
        ]),
        "in-progress",
      );
      assert.deepEqual(await finish(second, attemptB, null), { kind: "failed" });
      await refund(attemptB, 2200);
      await db.exec("reset role");
      assert.equal(await value("select tokens_left as result from public.ai_token_quota"), 26300);
      assert.deepEqual(await finish(second, attemptB, null), { kind: "already-finalized" });
    },
  );
});
