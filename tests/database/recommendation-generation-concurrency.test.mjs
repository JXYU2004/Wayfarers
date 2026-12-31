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
    "20261223010000_saved_place_occurrences.sql",
    "20261226000000_recommendation_generation_expiry.sql",
    "20261230000000_recommendation_form.sql",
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
      select public.finalize_recommendation_generation('${owner}','${requestId}','${original.workId}',null,null,null);`),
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
        null,null,null);\n`;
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
       select public.finalize_recommendation_generation('${owner}','${requestId}','${attempt.workId}',null,null,null);`,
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

test("competing retries recover an expired attempt and reserve its replacement once", async () => {
  const pg = await postgresCluster();
  try {
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    await pg.query(`set role authenticated; set request.jwt.claim.sub='${owner}';
      select * from public.insert_or_update_form('${JSON.stringify(questionnaire())}'::jsonb);`);
    const id = await pg.query("select recommendation_request_id from public.form");
    const admit = `set role service_role; select public.admit_recommendation_generation('${owner}','${id}',4996,1,1);\n`;
    const old = JSON.parse(await pg.query(admit));
    await pg.query(`alter table public.recommendation_request disable trigger guard_recommendation_request;
      update public.recommendation_request set work_expires_at=clock_timestamp();
      alter table public.recommendation_request enable trigger guard_recommendation_request;`);
    const first = pg.session("begin;\n" + admit + "\\echo RECOVERED\n", "expiry-winner", true);
    await waitFor(() => first.output().includes("RECOVERED"), "first recovery");
    const second = pg.session(admit, "expiry-follower");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='expiry-follower' and wait_event='advisory'",
        )) === "1",
      "competing recovery",
    );
    first.child.stdin.end("commit;\n\\q\n");
    const winner = JSON.parse((await first.done).split(/\r?\n/)[0]);
    assert.equal(winner.kind, "admitted");
    assert.notEqual(winner.workId, old.workId);
    assert.equal(JSON.parse(await second.done).kind, "existing-work");
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota"), "20008");
    const late = await pg.query(
      `set role service_role; select public.finalize_recommendation_generation('${owner}','${id}','${old.workId}',null,null,null)`,
    );
    assert.equal(JSON.parse(late).kind, "already-finalized");
  } finally {
    await pg.close();
  }
});

test("finalization rechecks expiry after lock waits and rolls back output saved too late", async () => {
  const pg = await postgresCluster();
  try {
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    await pg.query(`set role authenticated; set request.jwt.claim.sub='${owner}';
      select * from public.insert_or_update_form('${JSON.stringify(questionnaire())}'::jsonb);`);
    const id = await pg.query("select recommendation_request_id from public.form");
    const attempt = JSON.parse(
      await pg.query(
        `set role service_role; select public.admit_recommendation_generation('${owner}','${id}',4996,1,1)`,
      ),
    );
    const blocker = pg.session(
      `begin; select pg_advisory_xact_lock(hashtextextended('wayfarers.form:${owner}',0));
      alter table public.recommendation_request disable trigger guard_recommendation_request;
      update public.recommendation_request set work_expires_at=clock_timestamp()+interval '1 second';
      alter table public.recommendation_request enable trigger guard_recommendation_request;
      \\echo LOCKED\n`,
      "expiry-blocker",
      true,
    );
    await waitFor(() => blocker.output().includes("LOCKED"), "owner lock");
    const late = pg.session(
      `set role service_role; select public.finalize_recommendation_generation('${owner}','${id}','${attempt.workId}',null,null,null);`,
      "expiry-finalizer",
    );
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='expiry-finalizer' and wait_event='advisory'",
        )) === "1",
      "waiting finalizer",
    );
    blocker.child.stdin.end("select pg_sleep(1.1); commit;\n\\q\n");
    await blocker.done;
    assert.equal(JSON.parse(await late.done).kind, "already-finalized");
    assert.equal(await pg.query("select status from public.recommendation_request"), "failed");
    assert.equal(await pg.query("select tokens_left from public.ai_token_quota"), "25004");

    // A deadline can also pass inside save_recommendation; its content must roll back.
    const retry = JSON.parse(
      await pg.query(
        `set role service_role; select public.admit_recommendation_generation('${owner}','${id}',4996,1,1)`,
      ),
    );
    await pg.query(`create sequence late_insert;
      create function delay_result() returns trigger language plpgsql as $$ begin
        perform nextval('public.late_insert'); perform pg_sleep(1.1); return new; end $$;
      create trigger delay_result before insert on public.recommendation for each row execute function delay_result();
      alter table public.recommendation_request disable trigger guard_recommendation_request;
      update public.recommendation_request set work_expires_at=clock_timestamp()+interval '1 second';
      alter table public.recommendation_request enable trigger guard_recommendation_request;`);
    const { tripName, departureDate, returnDate, destinations, interests } = questionnaire();
    const snapshot = JSON.stringify({
      tripName,
      departureDate,
      returnDate,
      destinations,
      interests,
    });
    const output = await readFile(
      new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
      "utf8",
    );
    const tooLate =
      await pg.query(`set role service_role; select public.finalize_recommendation_generation('${owner}','${id}','${retry.workId}',
      '${snapshot.replaceAll("'", "''")}'::jsonb,'${output.replaceAll("'", "''")}'::jsonb,
      '${JSON.stringify({ version: 1, answers: questionnaire() }).replaceAll("'", "''")}'::jsonb)`);
    assert.equal(JSON.parse(tooLate).kind, "already-finalized");
    assert.equal(await pg.query("select is_called from late_insert"), "t");
    assert.equal(await pg.query("select count(*) from public.recommendation"), "0");
    assert.equal(await pg.query("select status from public.recommendation_request"), "failed");
  } finally {
    await pg.close();
  }
});
