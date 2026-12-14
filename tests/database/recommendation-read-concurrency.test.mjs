import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bootstrap, migrations, owner, questionnaire } from "./support/form-database.mjs";
import { postgresCluster, waitFor } from "./support/postgres-cluster.mjs";

test("latest display selects after a competing save commits; the entry probe never waits for that lock", async () => {
  const pg = await postgresCluster();
  try {
    const additions = await Promise.all(
      ["20261209010000_recommendation_storage.sql", "20261209020000_recommendation_reads.sql"].map(
        (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"),
      ),
    );
    await pg.query(bootstrap + [...migrations, ...additions].join("\n"));
    const { tripName, departureDate, returnDate, destinations, interests } = questionnaire();
    const example = JSON.parse(
      await readFile(
        new URL("../../docs/stage-2/recommendation-example.json", import.meta.url),
        "utf8",
      ),
    );
    const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
    const save = `select public.save_recommendation('${owner}',
      ${literal({ tripName, departureDate, returnDate, destinations, interests })},
      ${literal(example)}) ->> 'id';\n`;
    const previous = await pg.query(save);
    const writer = pg.session("begin;\n" + save + "\\echo SAVED\n", "latest-writer", true);
    await waitFor(() => writer.output().includes("SAVED"), "uncommitted owner save");
    const newest = writer.output().split(/\r?\n/)[0];
    const authenticate = `set role authenticated; set request.jwt.claim.sub='${owner}';\n`;
    assert.equal(
      await pg.query(
        authenticate +
          "select public.read_my_latest_recommendation(false)#>>'{recommendation,id}';",
      ),
      previous,
    );
    const reader = pg.session(
      authenticate + "select public.read_my_latest_recommendation(true)#>>'{recommendation,id}';",
      "latest-reader",
    );
    await waitFor(
      async () =>
        (await pg.query(
          "select count(*) from pg_stat_activity where application_name='latest-reader' and wait_event='advisory';",
        )) === "1",
      "latest display waiting for the owner save",
    );
    writer.child.stdin.end("commit;\n\\q\n");
    await writer.done;
    assert.equal(await reader.done, newest);
  } finally {
    await pg.close();
  }
});
