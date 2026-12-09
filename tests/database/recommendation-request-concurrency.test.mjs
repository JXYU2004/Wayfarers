import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bootstrap, migrations, owner, questionnaire } from "./support/form-database.mjs";
import { postgresCluster, waitFor } from "./support/postgres-cluster.mjs";

test("initial assignment and stale-tab saves serialize without duplicate or lost request identities", async () => {
  const pg = await postgresCluster();
  try {
    const additions = await Promise.all(
      [
        "20261209010000_recommendation_storage.sql",
        "20261209020000_recommendation_reads.sql",
        "20261209030000_recommendation_requests.sql",
      ].map((name) =>
        readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"),
      ),
    );
    const economic = questionnaire({ budget: "budget" });
    const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
    const authenticate = `set role authenticated; set request.jwt.claim.sub='${owner}';\n`;
    const save = (
      answers,
    ) => `do $$ begin perform public.insert_or_update_form(${literal(answers)}); end $$;
      select recommendation_request_id from public.form;\n`;
    await pg.query(bootstrap + migrations.join("\n"));
    await pg.query(
      authenticate + `select form_id from public.insert_or_update_form(${literal(economic)});`,
    );
    await pg.query(additions.join("\n"));

    const resolve =
      "select public.resolve_my_recommendation(1,1,false)#>>'{resolution,requestId}';\n";
    const first = pg.session(
      "begin;\n" + authenticate + resolve + "\\echo INITIALIZED\n",
      "request-initializer",
      true,
    );
    await waitFor(() => first.output().includes("INITIALIZED"), "first initialization");
    const duplicate = pg.session(authenticate + resolve, "request-duplicate");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='request-duplicate' and wait_event='advisory';",
        )) === "1",
      "duplicate initialization to wait",
    );
    const a = first.output().split(/\r?\n/)[0];
    first.child.stdin.end("commit;\n\\q\n");
    await first.done;
    assert.equal(await duplicate.done, a);

    const writer = pg.session(
      "begin;\n" + authenticate + save({ ...economic, budget: "premium" }) + "\\echo SAVED\n",
      "request-writer",
      true,
    );
    await waitFor(() => writer.output().includes("SAVED"), "premium save");
    const b = writer.output().split(/\r?\n/)[0];
    const stale = pg.session(authenticate + save(economic), "request-stale-tab");
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='request-stale-tab' and wait_event='advisory';",
        )) === "1",
      "stale economic save to wait",
    );
    writer.child.stdin.end("commit;\n\\q\n");
    await writer.done;
    const c = await stale.done;
    assert.equal(new Set([a, b, c]).size, 3);
    assert.equal(await pg.query(authenticate + save(economic)), c);
    assert.equal(await pg.query("select count(*) from public.recommendation_request;"), "3");
  } finally {
    await pg.close();
  }
});
