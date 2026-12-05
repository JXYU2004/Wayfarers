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
const component = (path, value) =>
  `select row_to_json(f) from public.update_form_component('${path}',${literal(value)}) f;\n`;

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
      await t.test(
        "cleanup skips an in-flight load and preserves its freshly active profile",
        async () => {
          await pg.query(`update public.form set created_at=now()-interval '91 days' where user_id='${owner}';
          update wayfarers_private.profile_activity set last_active_at=now()-interval '91 days' where user_id='${owner}';`);
          const reader = pg.session(
            begin() + "select public.load_my_form();\n\\echo LOADED\n",
            "wayfarers-retention-reader",
            true,
          );
          await waitFor(() => reader.output().includes("LOADED"), "load holding owner lock");
          const run = "select wayfarers_private.cleanup_anonymous_profiles(false,100);";
          assert.equal(JSON.parse(await pg.query(run)).deleted_users, 0);
          reader.child.stdin.end("commit;\n\\q\n");
          await reader.done;
          assert.equal(JSON.parse(await pg.query(run)).deleted_users, 0);
          assert.equal(
            await pg.query(`select count(*) from public.form where user_id='${owner}';`),
            "1",
          );
        },
      );
    } finally {
      await pg.close();
    }
  },
);

test(
  "selective changes serialize with full saves and patch the current committed Form",
  { timeout: 120000 },
  async (t) => {
    const pg = await postgresCluster();
    try {
      await pg.query(bootstrap + migrations.join("\n"));
      for (const scenario of [
        "component then full",
        "full then component",
        "first save then component",
        "component then component",
      ]) {
        await t.test(scenario, async () => {
          await pg.query("delete from public.form;");
          let original;
          if (scenario !== "first save then component") {
            original = result(await pg.query(begin() + save(questionnaire()) + "commit;"));
          }
          const other = result(
            await pg.query(
              begin(stranger) +
                save(questionnaire({ destinations: ["Independent component place"] })) +
                "commit;",
            ),
          );
          const firstAnswers = questionnaire({ styleNotes: "First writer" });
          const aIsFull =
            scenario === "full then component" || scenario === "first save then component";
          const bIsFull = scenario === "component then full";
          const a = pg.session(
            begin() +
              (aIsFull ? save(firstAnswers) : component("styleNotes", "First writer")) +
              "\\echo SAVED\n",
            "wayfarers-component-a",
            true,
          );
          await waitFor(() => a.output().includes("SAVED"), "first component/full writer");
          const first = result(a.output());
          const secondAnswers = questionnaire({ additionalInstructions: "Full replacement wins" });
          const b = pg.session(
            begin() +
              (bIsFull
                ? save(secondAnswers)
                : component("additionalInstructions", "Selective second writer")) +
              "commit;",
            "wayfarers-component-b",
          );
          await waitFor(
            async () =>
              (await pg.query(
                "select count(*) from pg_stat_activity where application_name='wayfarers-component-b' and wait_event='advisory';",
              )) === "1",
            "second writer to wait before reading",
          );
          assert.equal(
            await pg.query(`select count(*) from public.form where user_id='${owner}';`),
            original ? "1" : "0",
          );
          // A different owner can update while the first owner's lock is held.
          const independent = result(
            await pg.query(begin(stranger) + component("walking", "minimal") + "commit;"),
          );
          assert.equal(independent.form_id, other.form_id);
          a.child.stdin.end("commit;\n\\q\n");
          await a.done;
          const last = result(await b.done);
          assert.deepEqual(
            last.json,
            bIsFull
              ? secondAnswers
              : { ...firstAnswers, additionalInstructions: "Selective second writer" },
          );
          if (bIsFull) assert.notEqual(last.form_id, first.form_id);
          else {
            assert.equal(last.form_id, first.form_id);
            assert.equal(last.created_at, first.created_at);
          }
          if (!aIsFull) assert.equal(first.form_id, original.form_id);
          assert.equal(
            await pg.query(`select count(*) from public.form where user_id='${owner}';`),
            "1",
          );
          assert.equal(
            await pg.query(`select count(*) from public.form f join public.practical_preference p using(form_id)
          join public.travel_style s using(form_id) where f.user_id='${owner}'
          and p.additional_travel_instructions=f.json->>'additionalInstructions'
          and s.additional_travel_instructions=f.json->>'styleNotes';`),
            "1",
          );
        });
      }
      await t.test(
        "failed selective writer retains the preceding full save and rolls back new Locations",
        async () => {
          await pg.query(`create function public.fail_component_destination() returns trigger language plpgsql as $$
        begin if new.location='Concurrent rollback location' then raise exception 'Simulated component failure'; end if; return new; end; $$;
        create trigger fail_component_destination before insert on public.destination for each row execute function public.fail_component_destination();`);
          const a = pg.session(
            begin() + save(questionnaire({ styleNotes: "Committed full save" })) + "\\echo SAVED\n",
            "wayfarers-component-a",
            true,
          );
          await waitFor(() => a.output().includes("SAVED"), "full writer before failed component");
          const first = result(a.output());
          const b = pg.session(
            begin() + component("destinations", ["Concurrent rollback location"]) + "commit;",
            "wayfarers-component-b",
          );
          await waitFor(
            async () =>
              (await pg.query(
                "select count(*) from pg_stat_activity where application_name='wayfarers-component-b' and wait_event='advisory';",
              )) === "1",
            "failed component lock wait",
          );
          a.child.stdin.end("commit;\n\\q\n");
          await a.done;
          await assert.rejects(b.done, /Simulated component failure/);
          const stored = result(
            await pg.query(
              `select row_to_json(f) from (select form_id::text, user_id, json, created_at, updated_at from public.form where user_id='${owner}') f;`,
            ),
          );
          assert.deepEqual(stored, first);
          assert.equal(
            await pg.query(
              "select count(*) from public.location where location='Concurrent rollback location';",
            ),
            "0",
          );
          await pg.query(
            "drop trigger fail_component_destination on public.destination; drop function public.fail_component_destination();",
          );
        },
      );
      await t.test(
        "different owners selectively add overlapping Locations without duplicating or replacing Forms",
        async () => {
          const ids = await pg.query(
            "select string_agg(form_id::text, ',' order by user_id) from public.form;",
          );
          const a = pg.session(
            begin() +
              component("destinations", ["Component shared B", "Component shared A"]) +
              "\\echo SAVED\n",
            "wayfarers-component-a",
            true,
          );
          await waitFor(() => a.output().includes("SAVED"), "component shared lookup insertion");
          const b = pg.session(
            begin(stranger) +
              component("destinations", ["Component shared A", "Component shared B"]) +
              "commit;",
            "wayfarers-component-b",
          );
          await waitFor(
            async () =>
              (await pg.query(
                "select count(*) from pg_stat_activity where application_name='wayfarers-component-b' and wait_event_type='Lock';",
              )) === "1",
            "overlapping component lookup wait",
          );
          a.child.stdin.end("commit;\n\\q\n");
          await a.done;
          await b.done;
          assert.equal(
            await pg.query(
              "select string_agg(form_id::text, ',' order by user_id) from public.form;",
            ),
            ids,
          );
          assert.equal(
            await pg.query(
              "select count(*) from public.location where location in ('Component shared A','Component shared B');",
            ),
            "2",
          );
          assert.equal(
            await pg.query(
              "select count(*) from public.destination where location in ('Component shared A','Component shared B');",
            ),
            "4",
          );
          assert.equal(
            await pg.query(
              "select count(*) from public.form f join public.destination d using(form_id) where f.json->'destinations' ? d.location;",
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
