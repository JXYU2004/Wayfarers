import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bootstrap, migrations, owner, questionnaire } from "./support/form-database.mjs";
import { postgresCluster, waitFor } from "./support/postgres-cluster.mjs";

const additions = await Promise.all(
  [
    "20261209000000_ai_token_quota.sql",
    "20261209010000_recommendation_storage.sql",
    "20261209020000_recommendation_reads.sql",
    "20261209030000_recommendation_requests.sql",
    "20261210000000_trip_name_uniqueness.sql",
    "20261213000000_recommendation_generation.sql",
    "20261214000000_saved_form_request_identity.sql",
    "20261218000000_recommendation_save_blocking.sql",
  ].map((name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")),
);

test("cancelled work rejects automatic admission and concurrent explicit retries reserve once", async () => {
  const pg = await postgresCluster();
  try {
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    const answers = JSON.stringify(questionnaire()).replaceAll("'", "''");
    await pg.query(`set role authenticated; set request.jwt.claim.sub='${owner}';
      select form_id from public.insert_or_update_form('${answers}'::jsonb);`);
    const requestId = await pg.query("select recommendation_request_id from public.form;");
    const admit = `set role service_role;
      select public.admit_recommendation_generation('${owner}','${requestId}',4996,1,1);`;
    const original = JSON.parse(await pg.query(admit));
    await pg.query(`set role service_role;
      select public.cancel_recommendation_generation('${owner}','${requestId}','${original.workId}');`);
    assert.equal(JSON.parse(await pg.query(admit)).kind, "cancelled");
    const retry = `set role service_role;
      select public.admit_recommendation_generation('${owner}','${requestId}',4996,1,1,'${original.workId}');\n`;
    const winner = pg.session(
      "begin;\n" + retry + "\\echo RETRYING\n",
      "cancel-retry-winner",
      true,
    );
    await waitFor(() => winner.output().includes("RETRYING"), "explicit retry admission");
    const duplicate = pg.session(retry, "cancel-retry-duplicate");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='cancel-retry-duplicate' and wait_event='advisory';",
        )) === "1",
      "duplicate retry to wait",
    );
    const admitted = JSON.parse(winner.output().split(/\r?\n/)[0]);
    winner.child.stdin.end("commit;\n\\q\n");
    await winner.done;
    assert.equal(admitted.kind, "admitted");
    assert.notEqual(admitted.workId, original.workId);
    assert.equal(JSON.parse(await duplicate.done).kind, "existing-work");
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota;"), "20008");
    assert.equal(
      JSON.parse(
        await pg.query(`set role service_role;
      select public.finalize_recommendation_generation('${owner}','${requestId}','${original.workId}',null,null);`),
      ).kind,
      "already-finalized",
    );
    assert.equal(
      await pg.query("select work_id from public.recommendation_request;"),
      admitted.workId,
    );
  } finally {
    await pg.close();
  }
});

test("concurrent callers claim/reserve once, and duplicate finalizations refund once", async () => {
  const pg = await postgresCluster();
  try {
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    const answers = JSON.stringify(questionnaire()).replaceAll("'", "''");
    await pg.query(`set role authenticated; set request.jwt.claim.sub='${owner}';
      select form_id from public.insert_or_update_form('${answers}'::jsonb);`);
    const requestId = await pg.query("select recommendation_request_id from public.form;");
    const admit = `set role service_role;
      select public.admit_recommendation_generation('${owner}','${requestId}',4996,1,1);\n`;
    const winner = pg.session("begin;\n" + admit + "\\echo ADMITTED\n", "generation-winner", true);
    await waitFor(() => winner.output().includes("ADMITTED"), "winner admission");
    const duplicate = pg.session(admit, "generation-duplicate");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='generation-duplicate' and wait_event='advisory';",
        )) === "1",
      "duplicate admission to wait",
    );
    const claim = JSON.parse(winner.output().split(/\r?\n/)[0]);
    winner.child.stdin.end("commit;\n\\q\n");
    await winner.done;
    assert.equal(JSON.parse(await duplicate.done).kind, "existing-work");
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota;"), "25004");
    const finish = `set role service_role;
      select public.finalize_recommendation_generation('${owner}','${requestId}','${claim.workId}',
        null,null);\n`;
    const settler = pg.session(
      "begin;\n" + finish + "\\echo FINALIZED\n",
      "generation-settler",
      true,
    );
    await waitFor(() => settler.output().includes("FINALIZED"), "first settlement");
    const repeat = pg.session(finish, "generation-repeat");
    const cancellation = pg.session(
      `set role service_role;
       select public.cancel_recommendation_generation('${owner}','${requestId}','${claim.workId}');`,
      "finished-cancellation",
    );
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='generation-repeat' and wait_event='advisory';",
        )) === "1",
      "duplicate settlement to wait",
    );
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='finished-cancellation' and wait_event='advisory';",
        )) === "1",
      "cancellation to wait for finalization",
    );
    settler.child.stdin.end("commit;\n\\q\n");
    const finalized = JSON.parse((await settler.done).split(/\r?\n/)[0]);
    const duplicateFinalization = JSON.parse(await repeat.done);
    assert.equal(duplicateFinalization.kind, "already-finalized");
    assert.equal(await cancellation.done, "f");
    // Mirror the backend: only the first finalization proceeds to a separate refund.
    assert.notEqual(finalized.kind, "already-finalized");
    const refund = Math.max(0, claim.reservedTokens - 1500);
    await pg.query(`set role service_role;
      select public.refund_recommendation_tokens('${owner}','${claim.resetAt}',${refund});`);
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota;"), "28500");
  } finally {
    await pg.close();
  }
});

test("saves wait for admission, and cancellation releases saving while rejecting late finalization", async () => {
  const pg = await postgresCluster();
  try {
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    const authenticate = `set role authenticated; set request.jwt.claim.sub='${owner}';\n`;
    const save = (answers) => `select form_id from public.insert_or_update_form(
      '${JSON.stringify(answers).replaceAll("'", "''")}'::jsonb);\n`;
    await pg.query(authenticate + save(questionnaire()));
    const requestId = await pg.query("select recommendation_request_id from public.form;");
    const admission = pg.session(
      `begin; set role service_role;
       select public.admit_recommendation_generation('${owner}','${requestId}',4996,1,1);
       \\echo ADMITTED\n`,
      "blocking-admission",
      true,
    );
    await waitFor(() => admission.output().includes("ADMITTED"), "admission before save");
    const attempt = JSON.parse(admission.output().split(/\r?\n/)[0]);
    const saving = authenticate + save(questionnaire({ budget: "premium" }));
    const blocked = pg.session(saving, "blocked-save");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='blocked-save' and wait_event='advisory';",
        )) === "1",
      "save to wait for admission",
    );
    admission.child.stdin.end("commit;\n\\q\n");
    await admission.done;
    await assert.rejects(blocked.done, /Recommendation generation is in progress/);
    assert.equal(await pg.query("select json->>'budget' from public.form;"), "midrange");

    const cancelling = pg.session(
      `begin; set role service_role;
       select public.cancel_recommendation_generation('${owner}','${requestId}','${attempt.workId}');
       \\echo CANCELLED\n`,
      "save-cancellation",
      true,
    );
    await waitFor(
      () => cancelling.output().includes("CANCELLED"),
      "cancellation before retry save",
    );
    const resumed = pg.session(saving, "resumed-save");
    const late = pg.session(
      `set role service_role;
       select public.finalize_recommendation_generation('${owner}','${requestId}','${attempt.workId}',null,null);`,
      "cancelled-finalization",
    );
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name in ('resumed-save','cancelled-finalization') and wait_event='advisory';",
        )) === "2",
      "save and late finalization to wait for cancellation",
    );
    cancelling.child.stdin.end("commit;\n\\q\n");
    assert.equal((await cancelling.done).split(/\r?\n/)[0], "t");
    await resumed.done;
    assert.equal(JSON.parse(await late.done).kind, "already-finalized");
    assert.equal(await pg.query("select json->>'budget' from public.form;"), "premium");
    assert.notEqual(
      await pg.query("select recommendation_request_id from public.form;"),
      requestId,
    );
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota;"), "25004");
  } finally {
    await pg.close();
  }
});
