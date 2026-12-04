import assert from "node:assert/strict";
import test from "node:test";
import {
  bootstrap,
  migrations,
  owner,
  stranger,
  questionnaire,
  detailTables,
} from "./support/form-database.mjs";
import { postgresCluster, waitFor } from "./support/postgres-cluster.mjs";

const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const begin = (user = owner) =>
  `begin; set local role authenticated; set local request.jwt.claim.sub='${user}';\n`;
const save = (answers) =>
  `select row_to_json(f) from public.insert_or_update_form(${literal(answers)}) f;\n`;
const result = (output) => JSON.parse(output.split(/\r?\n/).find((line) => line.startsWith("{")));

test(
  "separate PostgreSQL connections serialize first saves, replacements and failed competitors",
  { timeout: 120000 },
  async (t) => {
    const pg = await postgresCluster();
    try {
      await pg.query(bootstrap + migrations.join("\n"));
      for (const existing of [false, true]) {
        await t.test(
          existing ? "simultaneous replacement saves" : "simultaneous first saves",
          async () => {
            await pg.query("delete from public.form;");
            let original;
            if (existing)
              original = result(
                await pg.query(
                  begin() + save(questionnaire({ styleNotes: "Original" })) + "commit;",
                ),
              );
            const a = pg.session(
              begin() + save(questionnaire({ styleNotes: "Writer A" })) + "\\echo SAVED\n",
              "wayfarers-writer-a",
              true,
            );
            await waitFor(
              () => a.output().includes("SAVED"),
              "writer A to insert and hold its transaction",
            );
            const first = result(a.output());
            const answers = questionnaire({ styleNotes: "Writer B" });
            const b = pg.session(begin() + save(answers) + "commit;", "wayfarers-writer-b");
            await waitFor(
              async () =>
                (await pg.query(
                  "select count(*) from pg_stat_activity where application_name='wayfarers-writer-b' and wait_event_type='Lock' and wait_event='advisory';",
                )) === "1",
              "writer B to wait on the owner advisory lock",
            );
            // Readers see the previous committed Form until the replacement commits.
            assert.equal(
              await pg.query(`select count(*) from public.form where user_id='${owner}';`),
              existing ? "1" : "0",
            );
            if (original)
              assert.equal(
                await pg.query(`select form_id::text from public.form where user_id='${owner}';`),
                original.form_id,
              );
            // An unrelated owner must not wait on this owner's lock.
            await pg.query(
              begin(stranger) +
                save(questionnaire({ destinations: ["Independent place"] })) +
                "commit;",
            );
            a.child.stdin.end("commit;\n\\q\n");
            await a.done;
            const last = result(await b.done);
            assert.notEqual(last.form_id, first.form_id);
            assert.deepEqual(last.json, answers);
            assert.equal(
              await pg.query(`select form_id::text from public.form where user_id='${owner}';`),
              last.form_id,
            );
            for (const table of detailTables) {
              assert.equal(
                await pg.query(
                  `select count(*) from public.${table} where form_id=${first.form_id};`,
                ),
                "0",
              );
              assert.equal(
                await pg.query(
                  `select count(*) from public.${table} where form_id=${last.form_id};`,
                ),
                table === "interest" ? "8" : table === "destination" ? "3" : "1",
              );
            }
            assert.equal(await pg.query("select count(*) from auth.users;"), "2");
          },
        );
      }
      await t.test("a failed waiting save preserves the preceding successful save", async () => {
        const a = pg.session(
          begin() + save(questionnaire({ styleNotes: "Successful winner" })) + "\\echo SAVED\n",
          "wayfarers-writer-a",
          true,
        );
        await waitFor(() => a.output().includes("SAVED"), "successful writer");
        const successful = result(a.output());
        const b = pg.session(
          begin() +
            save(questionnaire({ destinations: ["Failed writer location"], walking: "invalid" })) +
            "commit;",
          "wayfarers-writer-b",
        );
        await waitFor(
          async () =>
            (await pg.query(
              "select count(*) from pg_stat_activity where application_name='wayfarers-writer-b' and wait_event='advisory';",
            )) === "1",
          "failing writer to wait",
        );
        a.child.stdin.end("commit;\n\\q\n");
        await a.done;
        await assert.rejects(b.done, /walking_preference/);
        assert.equal(
          await pg.query(`select form_id::text from public.form where user_id='${owner}';`),
          successful.form_id,
        );
        assert.equal(
          await pg.query(
            "select count(*) from public.location where location='Failed writer location';",
          ),
          "0",
        );
      });
      await t.test(
        "different owners can concurrently insert overlapping shared locations",
        async () => {
          const a = pg.session(
            begin() +
              save(questionnaire({ destinations: ["Shared B", "Shared A"] })) +
              "\\echo SAVED\n",
            "wayfarers-writer-a",
            true,
          );
          await waitFor(() => a.output().includes("SAVED"), "shared lookup insertion");
          const b = pg.session(
            begin(stranger) +
              save(questionnaire({ destinations: ["Shared A", "Shared B"] })) +
              "commit;",
            "wayfarers-writer-b",
          );
          await waitFor(
            async () =>
              (await pg.query(
                "select count(*) from pg_stat_activity where application_name='wayfarers-writer-b' and wait_event_type='Lock';",
              )) === "1",
            "shared lookup conflict",
          );
          a.child.stdin.end("commit;\n\\q\n");
          await a.done;
          await b.done;
          assert.equal(
            await pg.query(
              "select count(*) from public.location where location in ('Shared A','Shared B');",
            ),
            "2",
          );
          assert.equal(
            await pg.query(
              "select count(*) from public.destination where location in ('Shared A','Shared B');",
            ),
            "4",
          );
        },
      );
    } finally {
      await pg.close();
    }
  },
);
