import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bootstrap, migrations, owner, questionnaire } from "./support/form-database.mjs";
import { postgresCluster, waitFor } from "./support/postgres-cluster.mjs";

test("concurrent callers claim/reserve once, and duplicate finalizations refund once", async () => {
  const pg = await postgresCluster();
  try {
    const additions = await Promise.all(
      [
        "20261209000000_ai_token_quota.sql",
        "20261209010000_recommendation_storage.sql",
        "20261209020000_recommendation_reads.sql",
        "20261209030000_recommendation_requests.sql",
        "20261213000000_recommendation_generation.sql",
      ].map((name) =>
        readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"),
      ),
    );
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
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='generation-repeat' and wait_event='advisory';",
        )) === "1",
      "duplicate settlement to wait",
    );
    settler.child.stdin.end("commit;\n\\q\n");
    const finalized = JSON.parse((await settler.done).split(/\r?\n/)[0]);
    const duplicateFinalization = JSON.parse(await repeat.done);
    assert.equal(duplicateFinalization.kind, "already-finalized");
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
