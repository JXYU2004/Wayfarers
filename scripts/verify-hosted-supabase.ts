import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { validProfile } from "../tests/fixtures";
import { discoveryStateSchema } from "../src/modules/recommendations/discovery";

// Deliberately separate from the localhost suite and its administrator cleanup.
// This creates two synthetic anonymous accounts using only a publishable key.
const { values } = parseArgs({
  options: {
    "project-ref": { type: "string" },
    "app-url": { type: "string" },
    recommendations: { type: "boolean", default: false },
    deployed: { type: "boolean", default: false },
    "save-limits": { type: "boolean", default: false },
  },
});
const projectRef = values["project-ref"];
assert.match(projectRef ?? "", /^[a-z]{20}$/, "Provide --project-ref explicitly");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
assert.equal(new URL(url).origin, `https://${projectRef}.supabase.co`);
assert.ok(key?.startsWith("sb_publishable_"), "A publishable key is required");
const app = new URL(values["app-url"] ?? "http://127.0.0.1:3214");
if (values.deployed) {
  assert.ok(values["app-url"], "Provide --app-url explicitly for deployed verification");
  assert.ok(
    [
      "wayfarersai.vercel.app",
      "wayfarersai-git-stage-21-22-ai-research-nusc-o-week.vercel.app",
    ].includes(app.hostname),
    "Deployed verification only permits the verified Wayfarers production or research origin",
  );
  assert.equal(app.protocol, "https:");
  assert.equal(app.port, "");
} else {
  assert.ok(
    ["127.0.0.1", "localhost"].includes(app.hostname),
    "Use a local app against hosted Supabase, or explicitly opt in with --deployed",
  );
  assert.equal(app.protocol, "http:");
}
assert.equal(app.username + app.password + app.search + app.hash, "");
assert.equal(app.pathname, "/");

const runId = randomUUID();
const marker = `wayfarers-hosted-verification:${runId}`;
const report = {
  projectRef,
  app: app.origin,
  startedAt: new Date().toISOString(),
  marker,
  accounts: [] as string[],
  generations: [] as string[],
  checks: [] as string[],
  passed: false,
};
function pass(name: string) {
  report.checks.push(name);
  console.log(`PASS ${name}`);
}
async function account() {
  const jar = new Map<string, string>();
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const result = await client.auth.signInAnonymously();
  assert.equal(result.error?.code, undefined, "Anonymous sign-in must succeed");
  assert.ok(result.data.user?.is_anonymous);
  report.accounts.push(result.data.user.id);
  return {
    client,
    id: result.data.user.id,
    cookie: () => [...jar].map(([n, v]) => `${n}=${v}`).join("; "),
  };
}
type Owner = Awaited<ReturnType<typeof account>>;
async function api(owner: Owner | null, profile?: ReturnType<typeof validProfile>) {
  const response = await fetch(new URL("/api/trips", app), {
    method: profile ? "POST" : "GET",
    headers: {
      Origin: app.origin,
      ...(owner ? { Cookie: owner.cookie() } : {}),
      ...(profile ? { "Content-Type": "application/json" } : {}),
    },
    ...(profile ? { body: JSON.stringify({ profile }) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  assert.match(response.headers.get("cache-control") ?? "", /(?:^|,\s*)no-store(?:,|$)/);
  const body = await response.json();
  return { status: response.status, body };
}
async function form(owner: Owner) {
  const result = await owner.client.from("form").select("form_id::text,user_id,json").single();
  assert.equal(result.error?.code, undefined, "Owner must read exactly one current Form");
  assert.ok(result.data);
  return result.data;
}

try {
  assert.equal((await api(null)).status, 401);
  const a = await account();
  const b = await account();
  assert.notEqual(a.id, b.id);
  assert.deepEqual(await api(a), { status: 200, body: { profile: null } });
  assert.deepEqual(await api(b), { status: 200, body: { profile: null } });
  pass("Two real anonymous sessions; missing session denied; new owners load no profile");

  const answers = { ...validProfile(), styleNotes: `${marker}:A` };
  const saved = await api(a, answers);
  assert.equal(saved.status, 200, "Next.js must save through the hosted factory");
  assert.equal(saved.body.profile.id, a.id);
  assert.deepEqual(saved.body.profile.answers, answers);
  const first = await form(a);
  assert.equal(first.user_id, a.id);
  assert.deepEqual(first.json, answers);
  pass("Next.js save persists the exact questionnaire under the verified owner");

  const edited = { ...answers, styleNotes: `${marker}:A edited` };
  const replacement = await api(a, edited);
  assert.equal(replacement.status, 200);
  assert.equal(replacement.body.profile.id, a.id);
  const current = await form(a);
  assert.notEqual(current.form_id, first.form_id);
  assert.deepEqual(current.json, edited);
  const reloaded = await api(a);
  assert.equal(reloaded.status, 200);
  assert.deepEqual(reloaded.body.profile.answers, edited);
  pass("Edit replaces one Form, preserves the user UUID, and reloads from hosted storage");

  for (const [table, count] of [
    ["interest", 8],
    ["trip", 1],
    ["destination", 2],
    ["travel_style", 1],
    ["practical_preference", 1],
  ] as const) {
    const own = await a.client
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("form_id", current.form_id);
    assert.equal(own.error?.code, undefined, `Owner must read ${table}`);
    assert.equal(own.count, count, `${table} must match the saved questionnaire`);
    const stranger = await b.client.from(table).select("*").eq("form_id", current.form_id);
    assert.equal(stranger.error?.code, undefined);
    assert.deepEqual(stranger.data, [], `Other owners must not read ${table}`);
  }
  pass("All decomposed rows match; a second owner cannot read another owner's child rows");

  assert.deepEqual(await api(b), { status: 200, body: { profile: null } });
  const bSave = await api(b, {
    ...answers,
    ...(values.recommendations
      ? {
          destinations: ["Singapore"],
          startingLocation: "Changi Airport",
          endingLocation: "Singapore",
        }
      : {}),
    styleNotes: `${marker}:B`,
  });
  assert.equal(bSave.status, 200);
  const other = await form(b);
  for (const [reader, denied] of [
    [a, other],
    [b, current],
  ] as const) {
    const result = await reader.client.from("form").select("*").eq("form_id", denied.form_id);
    assert.equal(result.error?.code, undefined);
    assert.deepEqual(result.data, []);
  }
  pass("Two owners save independently and cannot read each other's Form by known ID");

  const forged = await a.client
    .rpc("insert_or_update_form", { p_json: { ...edited, user_id: b.id } })
    .single<Record<string, unknown>>();
  assert.equal(forged.error?.code, undefined);
  assert.ok(forged.data);
  assert.equal(forged.data.user_id, a.id);
  assert.deepEqual((await form(b)).json, other.json);
  pass("A forged owner in the direct RPC cannot select or overwrite another user's Form");

  for (const operation of [
    () => a.client.from("form").insert({ user_id: a.id, json: edited }),
    () => a.client.from("form").update({ json: answers }).eq("user_id", a.id),
    () => a.client.from("form").delete().eq("user_id", a.id),
  ]) {
    assert.equal((await operation()).error?.code, "42501", "Direct table mutations must be denied");
  }
  assert.deepEqual((await form(a)).json, edited);
  const privateRpc = await a.client.schema("wayfarers_private").rpc("cleanup_anonymous_profiles");
  const legacy = await a.client.schema("wayfarers_legacy").from("trip_profiles").select("*");
  assert.ok(privateRpc.error);
  assert.ok(legacy.error);
  pass("Direct INSERT/UPDATE/DELETE, private helpers and the legacy archive are inaccessible");

  const anonymous = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  assert.ok((await anonymous.from("form").select("*")).error);
  assert.ok((await anonymous.rpc("load_my_form")).error);
  for (const credential of ["invalid-jwt", a.id]) {
    const response = await fetch(`${url}/rest/v1/form?select=form_id`, {
      headers: { apikey: key, Authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.status, 401);
  }
  pass("The publishable key alone, invalid JWTs and leaked owner IDs cannot read private data");
  if (values["save-limits"]) {
    const limitedOwner = await account();
    const attempts = await Promise.all(
      Array.from({ length: 11 }, () =>
        api(limitedOwner, { ...answers, styleNotes: `${marker}:limit` }),
      ),
    );
    assert.equal(attempts.filter(({ status }) => status === 200).length, 10);
    assert.equal(attempts.filter(({ status }) => status === 429).length, 1);
    assert.equal((await form(limitedOwner)).json.styleNotes, `${marker}:limit`);
    pass("Eleven concurrent saves share one Redis allowance: ten succeed and one returns 429");
  }
  if (values.recommendations) {
    async function discovery(generate = false) {
      const response = await fetch(new URL("/api/recommendations", app), {
        method: generate ? "POST" : "GET",
        headers: {
          Origin: app.origin,
          Cookie: b.cookie(),
          ...(generate ? { "Content-Type": "application/json" } : {}),
        },
        ...(generate ? { body: JSON.stringify({ retry: false }) } : {}),
        signal: AbortSignal.timeout(90_000),
      });
      return discoveryStateSchema.parse(await response.json());
    }
    assert.equal((await discovery()).status, "missing");
    const overlapping = await Promise.all([discovery(true), discovery(true)]);
    assert.ok(
      overlapping.every((state) => ["ready", "pending"].includes(state.status)),
      "Overlapping generation requests must succeed or share pending work",
    );
    let generated = await discovery();
    for (let poll = 0; generated.status === "pending" && poll < 65; poll++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      generated = await discovery();
    }
    assert.equal(generated.status, "ready", "Real Gemini generation must finish and persist");
    if (generated.status !== "ready") throw new Error("No generated results");
    assert.deepEqual(generated.input, other.json);
    assert.deepEqual(generated.input.destinations, ["Singapore"]);
    report.generations.push(generated.generationId);
    const repeat = await discovery(true);
    assert.equal(repeat.status, "ready");
    if (repeat.status === "ready") assert.equal(repeat.generationId, generated.generationId);
    assert.deepEqual(await discovery(), generated);
    const hidden = await a.client
      .from("recommendation_generations")
      .select("*")
      .eq("id", generated.generationId);
    assert.equal(hidden.error?.code, undefined);
    assert.deepEqual(hidden.data, []);
    assert.equal((await b.client.from("recommendation_generations").select("id")).data?.length, 1);
    pass(
      "Real Gemini Singapore generation, overlapping requests, persistent cache reuse and generation owner isolation",
    );
  }
  report.passed = true;
} finally {
  const folder = new URL("../test-results/hosted-supabase/", import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL(`${runId}.json`, folder), JSON.stringify(report, null, 2) + "\n");
  console.log(`Non-secret verification report: test-results/hosted-supabase/${runId}.json`);
  console.log("Synthetic accounts are listed in the report for administrator cleanup.");
}
