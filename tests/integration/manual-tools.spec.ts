import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { validProfile } from "../fixtures";
import { localTestDatabase, withLocalTestData } from "./support/test-data";

const scripts = await Promise.all(
  ["forms.sql", "countries.sql", "info.sql", "delete-account.sql"].map((name) =>
    readFile(new URL(`../manual-testing/${name}`, import.meta.url), "utf8"),
  ),
);
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
const deleteScript = (userId: string) =>
  scripts[3].replace(
    "select * from pg_temp.delete_local_account();",
    `select * from pg_temp.delete_local_account(${literal(userId)}::uuid);`,
  );

test("manual SQL tools inspect data and delete only the selected local account", async ({
  page,
}) => {
  await withLocalTestData(page, async (testData) => {
    const admin = await localTestDatabase();
    const owners: string[] = [];
    const forms: string[] = [];
    for (let i = 0; i < 2; i++) {
      const db = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const signup = await db.auth.signInAnonymously();
      if (signup.data.user) testData.registerUser(signup.data.user.id);
      expect(signup.error).toBeNull();
      owners.push(signup.data.user!.id);
      const saved = await db
        .rpc("insert_or_update_form", {
          p_json: {
            ...validProfile(),
            destinations: testData.destinations,
            styleNotes: testData.marker,
          },
        })
        .single<{ form_id: string }>();
      expect(saved.error).toBeNull();
      forms.push(saved.data!.form_id);
    }
    const formsQuery = scripts[0].trim().replace(/;$/, "");
    const placesQuery = scripts[1].trim().replace(/;$/, "");
    const output = await admin.query(`${scripts[2]}
      begin;
      ${deleteScript(owners[0])}
      select jsonb_build_object(
        'deleted_user_exists', exists(select 1 from auth.users where id=${literal(owners[0])}::uuid),
        'deleted_form_exists', exists(select 1 from public.form where form_id=${literal(forms[0])}::bigint),
        'deleted_trip_exists', exists(select 1 from public.trip where form_id=${literal(forms[0])}::bigint),
        'deleted_interests', (select count(*) from public.interest where form_id=${literal(forms[0])}::bigint),
        'other_user_exists', exists(select 1 from auth.users where id=${literal(owners[1])}::uuid),
        'other_form_exists', exists(select 1 from public.form where form_id=${literal(forms[1])}::bigint),
        'joined_rows', (select count(*) from (${formsQuery}) f where f.user_id=${literal(owners[1])}::uuid),
        'shared_locations', (select count(*) from (${placesQuery}) l where l.country in (${testData.destinations.map(literal).join(",")})),
        'info', (select jsonb_agg(to_jsonb(i)) from pg_temp.info() i)
      );
      rollback;`);
    const result = JSON.parse(output.split(/\r?\n/).findLast((line) => line.startsWith("{"))!);
    expect(output.split(/\r?\n/)).toContain("1|0|1");
    expect(result).toMatchObject({
      deleted_user_exists: false,
      deleted_form_exists: false,
      deleted_trip_exists: false,
      deleted_interests: 0,
      other_user_exists: true,
      other_form_exists: true,
      joined_rows: 16,
      shared_locations: 2,
    });
    interface InfoRow {
      TABLE: string;
      "PRIMARY KEY": string;
      "FOREIGN KEYS": string;
      PURPOSE: string;
    }
    const info = result.info as InfoRow[];
    const tableNames = info.map((row) => row.TABLE);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        "Form",
        "Interest",
        "Trip",
        "Destination",
        "Country",
        "Travel_Style",
        "Practical_Preference",
        "auth.users",
        "wayfarers_legacy.trip_profiles",
      ]),
    );
    const byTable = new Map(info.map((row) => [row.TABLE, row]));
    expect(byTable.get("Form")).toMatchObject({
      "PRIMARY KEY": "form_id",
      "FOREIGN KEYS":
        "(user_id, recommendation_request_id) REFERENCES recommendation_request(user_id, id), user_id REFERENCES auth.users(id)",
    });
    expect(byTable.get("Interest")?.["PRIMARY KEY"]).toBe("type, form_id");
    expect(byTable.get("Destination")).toMatchObject({
      "PRIMARY KEY": "country, form_id",
      "FOREIGN KEYS": "country REFERENCES Country(country), form_id REFERENCES Trip(form_id)",
    });
    expect(byTable.get("Country")?.["FOREIGN KEYS"]).toBe("None");
    for (const row of info) expect(row.PURPOSE.length).toBeGreaterThan(0);
    await expect(admin.query(deleteScript(randomUUID()))).rejects.toThrow(
      "specified local account does not exist",
    );
  });
});
