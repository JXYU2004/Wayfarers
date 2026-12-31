import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { bootstrap, owner, stranger, questionnaire } from "./support/form-database.mjs";

const directory = new URL("../../supabase/migrations/", import.meta.url);
const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
const chain = await Promise.all(names.map((name) => readFile(new URL(name, directory), "utf8")));
const recommendationFormMigration = names.indexOf("20261230000000_recommendation_form.sql");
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
      "select public.finalize_recommendation_generation($1,$2,$3,$4::jsonb,$5::jsonb,p_recommendation_form => $6::jsonb) as result",
      [
        owner,
        form.id,
        attempt.workId,
        JSON.stringify({ tripName, departureDate, returnDate, destinations, interests }),
        response === null ? null : JSON.stringify(response),
        response === null ? null : JSON.stringify({ version: 1, answers: form.answers }),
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
      assert.equal(
        await value("select public.read_my_recommendation_form($1) as result", [results[1].id]),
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
    "full profiles survive Form replacement and renaming without changing other answers",
    async () => {
      const original = await save(
        questionnaire({
          styleNotes: "Quiet afternoons",
          additionalInstructions: "Vegetarian meals",
        }),
      );
      const result = await complete(original);
      await role();
      const access = await value(
        "select last_accessed_at as result from public.recommendation where id=$1",
        [result.id],
      );
      const read = () =>
        value("select public.read_my_recommendation_form($1) as result", [result.id]);
      assert.deepEqual((await read()).recommendation, {
        id: result.id,
        recommendationForm: { version: 1, answers: original.answers },
      });
      assert.deepEqual(
        await value("select last_accessed_at as result from public.recommendation where id=$1", [
          result.id,
        ]),
        access,
      );
      await save(
        questionnaire({
          tripName: "Another trip",
          budget: "premium",
          styleNotes: "Different notes",
        }),
      );
      assert.deepEqual((await read()).recommendation.recommendationForm.answers, original.answers);

      const renamed = await value(
        "select public.update_recommendation_component($1,'trip_name',$2::jsonb) as result",
        [result.id, JSON.stringify("Renamed holiday")],
      );
      assert.equal(renamed.trip_name, "Renamed holiday");
      assert.deepEqual(renamed.recommendation_form, {
        version: 1,
        answers: { ...original.answers, tripName: "Renamed holiday" },
      });
      await rejected(
        () =>
          value(
            "select public.update_recommendation_component($1,'recommendation_form',$2::jsonb) as result",
            [result.id, JSON.stringify(renamed.recommendation_form)],
          ),
        "22023",
      );
      await role("authenticated", stranger);
      assert.equal(await read(), null);
      await role("anon");
      await rejected(read, "42501");

      await role("service_role");
      await rejected(
        () => value("select public.save_recommendation($1,null,null,null) as result", [owner]),
        "22023",
      );
      await db.exec("reset role");
      await rejected(
        () =>
          db.query(
            "update public.recommendation set recommendation_form=jsonb_set(recommendation_form,'{answers,budget}','\"luxury\"') where id=$1",
            [result.id],
          ),
        "22023",
      );
    },
  );

  await scenario(
    "invalid or mismatched full profiles roll back completion and preserve the retained sets",
    async () => {
      const original = await save();
      await complete(original);
      const current = await save(questionnaire({ tripName: "Next trip" }));
      const attempt = await admit(current);
      const { tripName, departureDate, returnDate, destinations, interests } = current.answers;
      const comparison = { tripName, departureDate, returnDate, destinations, interests };
      await db.exec("reset role");
      const before = await value(
        "select jsonb_agg(to_jsonb(r) order by id) as result from public.recommendation r",
      );
      const missingNotes = { ...current.answers };
      delete missingNotes.additionalInstructions;
      for (const snapshot of [
        null,
        { version: 2, answers: current.answers },
        { version: 1, answers: missingNotes },
        { version: 1, answers: { ...current.answers, budget: "invalid" } },
        { version: 1, answers: { ...current.answers, interests: { ...interests, food: 0 } } },
      ]) {
        await role("service_role");
        await rejected(
          () =>
            value(
              "select public.finalize_recommendation_generation($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb) as result",
              [
                owner,
                current.id,
                attempt.workId,
                JSON.stringify(comparison),
                JSON.stringify(output),
                JSON.stringify(snapshot),
              ],
            ),
          "22023",
        );
        await db.exec("reset role");
        assert.deepEqual(
          await value(
            "select jsonb_agg(to_jsonb(r) order by id) as result from public.recommendation r",
          ),
          before,
        );
        assert.equal(
          await value("select status as result from public.recommendation_request where id=$1", [
            current.id,
          ]),
          "in-progress",
        );
      }
      assert.deepEqual(await finish(current, attempt, null), { kind: "failed" });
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

test("full-profile migration clears incomplete results while preserving Forms, bookmarks and quota", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(bootstrap + chain.slice(0, recommendationFormMigration).join("\n"));
  const answers = questionnaire();
  const { tripName, departureDate, returnDate, destinations, interests } = answers;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.query("select * from public.insert_or_update_form($1::jsonb)", [
    JSON.stringify(answers),
  ]);
  const old = (
    await db.query("select public.save_recommendation($1,$2::jsonb,$3::jsonb) as result", [
      owner,
      JSON.stringify({ tripName, departureDate, returnDate, destinations, interests }),
      JSON.stringify(output),
    ])
  ).rows[0].result;
  await db.query("select public.save_my_place('Japan',$1::jsonb,$2,'nature_and_scenery',0)", [
    JSON.stringify(output.categories.nature_and_scenery[0]),
    old.id,
  ]);
  const before = (
    await db.query(
      "select (select jsonb_agg(f) from public.form f) as forms, (select jsonb_agg(s) from public.saved_places s) as bookmarks, (select jsonb_agg(q) from public.ai_token_quota q) as quota",
    )
  ).rows[0];
  await db.exec(chain[recommendationFormMigration]);
  assert.equal(
    (await db.query("select count(*)::int as count from public.recommendation")).rows[0].count,
    0,
  );
  assert.deepEqual(
    (
      await db.query(
        "select (select jsonb_agg(f) from public.form f) as forms, (select jsonb_agg(s) from public.saved_places s) as bookmarks, (select jsonb_agg(q) from public.ai_token_quota q) as quota",
      )
    ).rows[0],
    before,
  );
  assert.equal(
    (
      await db.query(
        "select to_regprocedure('public.save_recommendation(uuid,jsonb,jsonb)') as writer, to_regprocedure('public.finalize_recommendation_generation(uuid,uuid,uuid,jsonb,jsonb)') as finalizer",
      )
    ).rows[0].writer,
    null,
  );
  assert.equal(
    (
      await db.query(
        "select to_regprocedure('public.finalize_recommendation_generation(uuid,uuid,uuid,jsonb,jsonb)') as finalizer",
      )
    ).rows[0].finalizer,
    null,
  );
});
