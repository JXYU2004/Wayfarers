import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import example from "../../docs/stage-2/recommendation-example.json" with { type: "json" };
import type { TravelProfile, SavedProfile } from "@/modules/travel-profile/contract";
import type { AdmittedGeneration } from "@/modules/recommendations/generation-contract";
import { ownedRecommendationStatusSchema } from "@/modules/recommendations/resolution-contract";
import { validProfile } from "../fixtures";
import { localTestDatabase, withLocalTestData } from "./support/test-data";

// Native focus changes need full Chromium, as in the existing return tests.
test.use({ channel: "chromium" });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const reservation = 4996;
type TestData = Parameters<Parameters<typeof withLocalTestData>[1]>[0];
type Owner = { id: string; client: SupabaseClient };

function trustedClient() {
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("These local integration cases require a local service key.");
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

// Auth issues the real session. The existing SSR SDK writes its real cookies into
// the test browser; no JWTs or recommendation endpoints are mocked or recorded.
async function owner(page: Page, data: TestData): Promise<Owner> {
  const cookies = new Map<string, string>();
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (values) => values.forEach(({ name, value }) => cookies.set(name, value)),
    },
  });
  const signup = await client.auth.signInAnonymously();
  if (signup.data.user) data.registerUser(signup.data.user.id);
  expect(signup.error?.code ?? null).toBeNull();
  if (!signup.data.user) throw new Error("Local anonymous signup returned no owner.");
  await page
    .context()
    .addCookies(
      [...cookies].map(([name, value]) => ({ name, value, url: "http://127.0.0.1:3002" })),
    );
  return { id: signup.data.user.id, client };
}

async function rpc(client: SupabaseClient, name: string, parameters: Record<string, unknown>) {
  const result = await client.rpc(name, parameters);
  // Compare only safe error codes; never include client/session credentials in assertions.
  expect(result.error?.code ?? null, name).toBeNull();
  return result.data;
}

async function status(page: Page) {
  const response = await page.request.get("/api/recommendations/resolve");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  return ownedRecommendationStatusSchema.parse(await response.json());
}

async function save(page: Page, answers: TravelProfile) {
  const response = await page.request.post("/api/trips", { data: { profile: answers } });
  expect(response.status()).toBe(200);
  const saved: SavedProfile = (await response.json()).profile;
  const current = await status(page);
  if (current.resolution.kind === "missing-profile") throw new Error("Saved Form is missing.");
  return { answers: saved.answers, requestId: current.resolution.requestId };
}

async function admit(admin: SupabaseClient, user: Owner, requestId: string, retryWorkId?: string) {
  const result = await rpc(admin, "admit_recommendation_generation", {
    p_user_id: user.id,
    p_request_id: requestId,
    p_reserved_tokens: reservation,
    p_prompt_version: 1,
    p_response_version: 1,
    ...(retryWorkId ? { p_retry_work_id: retryWorkId } : {}),
  });
  expect(result.kind).toBe("admitted");
  return { ...result, ownerId: user.id, requestId } as AdmittedGeneration;
}

async function finish(
  admin: SupabaseClient,
  attempt: AdmittedGeneration,
  answers: TravelProfile,
  response: typeof example | null = example,
) {
  const { tripName, departureDate, returnDate, destinations, interests } = answers;
  return rpc(admin, "finalize_recommendation_generation", {
    p_user_id: attempt.ownerId,
    p_request_id: attempt.requestId,
    p_work_id: attempt.workId,
    p_snapshot: { tripName, departureDate, returnDate, destinations, interests },
    p_response: response,
    p_recommendation_form: response === null ? null : { version: 1, answers },
  });
}

async function balance(user: Owner) {
  const result = await user.client.from("ai_token_quota").select("tokens_left,reset_at").single();
  expect(result.error?.code ?? null).toBeNull();
  return result.data!;
}

const answersFor = (data: TestData) => ({ ...validProfile(), styleNotes: data.marker });

test("real recommendation snapshots preserve original answers and rename both stored names", async ({
  page,
  browser,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const form = await save(page, {
      ...answersFor(data),
      additionalInstructions: "Vegetarian meals; avoid stairs",
    });
    const completed = await finish(
      trustedClient(),
      await admit(trustedClient(), user, form.requestId),
      form.answers,
    );
    const id = completed.recommendation.id;
    const read = () => rpc(user.client, "read_my_recommendation_form", { p_id: id });
    expect(await read()).toEqual({
      ownerId: user.id,
      recommendation: { id, recommendationForm: { version: 1, answers: form.answers } },
    });
    const access = await user.client
      .from("recommendation")
      .select("last_accessed_at")
      .eq("id", id)
      .single();
    await save(page, {
      ...form.answers,
      budget: "premium",
      additionalInstructions: "Changed instructions",
    });
    expect((await read()).recommendation.recommendationForm.answers).toEqual(form.answers);
    const after = await user.client
      .from("recommendation")
      .select("last_accessed_at")
      .eq("id", id)
      .single();
    expect(after.error).toBeNull();
    expect(after.data).toEqual(access.data);
    await rpc(user.client, "update_recommendation_component", {
      p_id: id,
      p_component: "trip_name",
      p_value: "Renamed itinerary source",
    });
    expect((await read()).recommendation.recommendationForm.answers).toEqual({
      ...form.answers,
      tripName: "Renamed itinerary source",
    });
    const context = await browser.newContext();
    try {
      const other = await owner(await context.newPage(), data);
      expect(await rpc(other.client, "read_my_recommendation_form", { p_id: id })).toBeNull();
    } finally {
      await context.close();
    }
  });
});

test("real recommendation APIs enforce authentication, owner isolation and trusted RPC permissions", async ({
  page,
  browser,
}) => {
  await withLocalTestData(page, async (data) => {
    expect((await page.request.get("/api/recommendations/latest/content")).status()).toBe(401);
    const user = await owner(page, data);
    const form = await save(page, answersFor(data));
    const admin = trustedClient();
    const completed = await finish(admin, await admit(admin, user, form.requestId), form.answers);
    expect(completed.kind).toBe("completed");
    const current = await save(page, { ...form.answers, budget: "premium" });
    const active = await admit(admin, user, current.requestId);
    const otherContext = await browser.newContext({ baseURL: "http://127.0.0.1:3002" });
    try {
      const otherPage = await otherContext.newPage();
      const other = await owner(otherPage, data);
      const hidden = await other.client
        .from("recommendation")
        .select("id")
        .eq("id", completed.recommendation.id);
      expect(hidden.error?.code ?? null).toBeNull();
      expect(hidden.data).toEqual([]);
      const latest = await otherPage.request.get(
        `/api/recommendations/latest/content?ownerId=${user.id}`,
      );
      expect(latest.status()).toBe(200);
      expect(await latest.json()).toEqual({ recommendation: null });
      const cancelled = await otherPage.request.post("/api/recommendations/cancel", {
        data: { requestId: current.requestId, workId: active.workId },
      });
      expect(cancelled.status()).toBe(409);
      expect(await cancelled.json()).toMatchObject({ kind: "not-cancelled", ownerId: other.id });
      expect((await status(page)).resolution).toEqual({
        kind: "in-progress",
        requestId: current.requestId,
        workId: active.workId,
      });
      const foreignRequest = await other.client
        .from("recommendation_request")
        .select("id")
        .eq("id", form.requestId);
      expect(foreignRequest.data).toEqual([]);
    } finally {
      await otherContext.close();
    }
    await finish(admin, active, current.answers);
    for (const caller of [
      user.client,
      createClient(url, key, { auth: { persistSession: false } }),
    ]) {
      const denied = await caller.rpc("admit_recommendation_generation", {
        p_user_id: user.id,
        p_request_id: form.requestId,
        p_reserved_tokens: reservation,
        p_prompt_version: 1,
        p_response_version: 1,
      });
      expect(denied.error?.code).toBe("42501");
    }
    expect((await status(page)).resolution).toMatchObject({
      kind: "ready",
      requestId: current.requestId,
    });
  });
});

test("real saves preserve unchanged request identity, distinguish A-B-A and reject stale preparation", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const a = await save(page, answersFor(data));
    expect((await save(page, a.answers)).requestId).toBe(a.requestId);
    const b = await save(page, { ...a.answers, budget: "premium" });
    const c = await save(page, a.answers);
    expect(new Set([a.requestId, b.requestId, c.requestId]).size).toBe(3);
    const paired = await rpc(user.client, "load_my_form_for_preparation", {
      p_expected_request_id: c.requestId,
    });
    expect(paired.json).toEqual(c.answers);
    const stale = await user.client.rpc("load_my_form_for_preparation", {
      p_expected_request_id: b.requestId,
    });
    expect(stale.error?.code).toBe("40001");
    const resolved = await page.request.post("/api/recommendations/resolve", {
      data: { requestId: a.requestId, status: "completed", ownerId: randomUUID() },
    });
    expect(await resolved.json()).toMatchObject({
      kind: "generation-required",
      requestId: c.requestId,
    });
  });
});

test("stored response round-trips through HTTP while Form edits preserve the immutable input snapshot", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const form = await save(page, answersFor(data));
    const completed = await finish(admin, await admit(admin, user, form.requestId), form.answers);
    const id = completed.recommendation.id;
    const response = await page.request.get("/api/recommendations/latest/content");
    expect(response.status()).toBe(200);
    expect((await response.json()).recommendation.response).toEqual(example);
    const columns =
      "snapshot_version,trip_name,departure_date,return_date,destinations,nature_score,adventure_score,culture_score,food_score,shopping_score,photography_score,relaxation_score,hidden_gems_score";
    const original = await user.client.from("recommendation").select(columns).eq("id", id).single();
    expect(original.data).toEqual({
      snapshot_version: 1,
      trip_name: form.answers.tripName,
      departure_date: form.answers.departureDate,
      return_date: form.answers.returnDate,
      destinations: form.answers.destinations,
      nature_score: form.answers.interests.nature,
      adventure_score: form.answers.interests.adventure,
      culture_score: form.answers.interests.culture,
      food_score: form.answers.interests.food,
      shopping_score: form.answers.interests.shopping,
      photography_score: form.answers.interests.photography,
      relaxation_score: form.answers.interests.relaxation,
      hidden_gems_score: form.answers.interests.hiddenGems,
    });
    await save(page, {
      ...form.answers,
      budget: "premium",
      interests: { ...form.answers.interests, nature: 1 },
    });
    const mutation = await user.client.rpc("update_recommendation_component", {
      p_id: id,
      p_component: "nature_score",
      p_value: 1,
    });
    expect(mutation.error?.code).toBe("22023");
    const retained = await user.client.from("recommendation").select(columns).eq("id", id).single();
    expect(retained.data).toEqual(original.data);
    expect((await status(page)).resolution.kind).toBe("generation-required");
  });
});

test("real newest-result reads distinguish creation from access and recover after LRU eviction", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const form = await save(page, { ...answersFor(data), tripName: `Retained ${i}` });
      ids.push(
        (await finish(admin, await admit(admin, user, form.requestId), form.answers)).recommendation
          .id,
      );
    }
    const rows = () => user.client.from("recommendation").select("id,last_accessed_at").order("id");
    const before = (await rows()).data;
    const metadata = await page.request.get("/api/recommendations/latest");
    expect((await metadata.json()).recommendation.id).toBe(ids[2]);
    await status(page);
    expect((await rows()).data).toEqual(before);
    const tokens = (await balance(user)).tokens_left;
    await rpc(user.client, "load_my_recommendation", { p_id: ids[0] });
    const newest = await page.request.get("/api/recommendations/latest/content");
    expect((await newest.json()).recommendation.id).toBe(ids[2]);
    const after = (await rows()).data!;
    expect(after.find((r) => r.id === ids[2])?.last_accessed_at).not.toBe(
      before!.find((r) => r.id === ids[2])?.last_accessed_at,
    );
    const fourth = await save(page, { ...answersFor(data), tripName: "Retained 3" });
    const saved = await finish(admin, await admit(admin, user, fourth.requestId), fourth.answers);
    expect((await rows()).data?.map((r) => r.id).sort()).toEqual(
      [ids[0], ids[2], saved.recommendation.id].sort(),
    );
    expect(await rpc(user.client, "load_my_recommendation", { p_id: ids[1] })).toBeNull();
    const recovered = await page.request.get("/api/recommendations/latest/content");
    expect((await recovered.json()).recommendation.id).toBe(saved.recommendation.id);
    expect((await balance(user)).tokens_left).toBe(tokens - reservation);
  });
});

test("real admission reserves once, blocks saves atomically and settles only the winning finalization", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const form = await save(page, answersFor(data));
    const parameters = {
      p_user_id: user.id,
      p_request_id: form.requestId,
      p_reserved_tokens: reservation,
      p_prompt_version: 1,
      p_response_version: 1,
    };
    const attempts = await Promise.all([
      rpc(admin, "admit_recommendation_generation", parameters),
      rpc(admin, "admit_recommendation_generation", parameters),
    ]);
    expect(attempts.map((a) => a.kind).sort()).toEqual(["admitted", "existing-work"]);
    const attempt = {
      ...attempts.find((a) => a.kind === "admitted"),
      ownerId: user.id,
      requestId: form.requestId,
    } as AdmittedGeneration;
    expect((await balance(user)).tokens_left).toBe(30000 - reservation);
    const original = await user.client.from("form").select("*").single();
    for (const answers of [form.answers, { ...form.answers, budget: "premium" }]) {
      const refused = await page.request.post("/api/trips", { data: { profile: answers } });
      expect(refused.status()).toBe(409);
      expect((await refused.json()).code).toBe("GENERATION_IN_PROGRESS");
    }
    const component = await user.client.rpc("update_form_component", {
      p_component: "budget",
      p_value: "premium",
    });
    expect(component.error?.code).toBe("WF001");
    expect((await user.client.from("form").select("*").single()).data).toEqual(original.data);
    const existing = await page.request.post("/api/recommendations/generate");
    expect(existing.status()).toBe(202);
    expect(await existing.json()).toMatchObject({ kind: "in-progress", workId: attempt.workId });
    const finals = await Promise.all([
      finish(admin, attempt, form.answers),
      finish(admin, attempt, form.answers),
    ]);
    expect(finals.map((f) => f.kind).sort()).toEqual(["already-finalized", "completed"]);
    // Mirror the coordinator: only a winning finalization issues its separate refund.
    await rpc(admin, "refund_recommendation_tokens", {
      p_user_id: user.id,
      p_period_end: attempt.resetAt,
      p_refund_tokens: reservation - 1500,
    });
    expect((await balance(user)).tokens_left).toBe(28500);
    const ready = await page.request.post("/api/recommendations/generate");
    expect(ready.status()).toBe(200);
    expect((await ready.json()).recommendation.response).toEqual(example);
    expect((await balance(user)).tokens_left).toBe(28500);
    await save(page, { ...form.answers, budget: "premium" });
  });
});

test("real cancellation persists across sessions and protects charges, retries and late results", async ({
  page,
  browser,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const form = await save(page, answersFor(data));
    const first = await admit(admin, user, form.requestId);
    const target = { requestId: form.requestId, workId: first.workId };
    const cancel = await page.request.post("/api/recommendations/cancel", { data: target });
    expect(cancel.status()).toBe(200);
    expect(await cancel.json()).toEqual({ ...target, ownerId: user.id, kind: "cancelled" });
    const charged = (await balance(user)).tokens_left;
    const fresh = await browser.newContext({ baseURL: "http://127.0.0.1:3002" });
    try {
      await fresh.addCookies(await page.context().cookies());
      const restored = await fresh.newPage();
      expect((await status(restored)).resolution).toEqual({ kind: "cancelled", ...target });
      const stopped = await restored.request.post("/api/recommendations/generate");
      expect(stopped.status()).toBe(409);
      expect(await stopped.json()).toEqual({ kind: "cancelled", ownerId: user.id, ...target });
      const countFailure = await restored.request.post("/api/recommendations/generate", {
        data: { retry: target },
      });
      expect(countFailure.status()).toBe(503);
      expect((await countFailure.json()).kind).toBe("token-count-failed");
    } finally {
      await fresh.close();
    }
    expect((await status(page)).resolution).toEqual({ kind: "cancelled", ...target });
    expect((await save(page, form.answers)).requestId).toBe(form.requestId);
    expect((await balance(user)).tokens_left).toBe(charged);
    expect((await finish(admin, first, form.answers)).kind).toBe("already-finalized");
    const stale = await rpc(admin, "admit_recommendation_generation", {
      p_user_id: user.id,
      p_request_id: form.requestId,
      p_reserved_tokens: reservation,
      p_prompt_version: 1,
      p_response_version: 1,
      p_retry_work_id: randomUUID(),
    });
    expect(stale.kind).toBe("cancelled");
    const exhausted = await rpc(admin, "admit_recommendation_generation", {
      p_user_id: user.id,
      p_request_id: form.requestId,
      p_reserved_tokens: 30001,
      p_prompt_version: 1,
      p_response_version: 1,
      p_retry_work_id: first.workId,
    });
    expect(exhausted.kind).toBe("allowance-exhausted");
    expect((await status(page)).resolution.kind).toBe("cancelled");
    const retryParameters = {
      p_user_id: user.id,
      p_request_id: form.requestId,
      p_reserved_tokens: reservation,
      p_prompt_version: 1,
      p_response_version: 1,
      p_retry_work_id: first.workId,
    };
    const retries = await Promise.all([
      rpc(admin, "admit_recommendation_generation", retryParameters),
      rpc(admin, "admit_recommendation_generation", retryParameters),
    ]);
    expect(retries.map((result) => result.kind).sort()).toEqual(["admitted", "existing-work"]);
    const retry = {
      ...retries.find((result) => result.kind === "admitted"),
      ownerId: user.id,
      requestId: form.requestId,
    } as AdmittedGeneration;
    expect(retry.workId).not.toBe(first.workId);
    const oldCancel = await page.request.post("/api/recommendations/cancel", { data: target });
    expect(oldCancel.status()).toBe(409);
    expect((await finish(admin, first, form.answers)).kind).toBe("already-finalized");
    expect((await balance(user)).tokens_left).toBe(charged - reservation);
    expect((await user.client.from("recommendation").select("id")).data).toEqual([]);
    expect((await finish(admin, retry, form.answers, null)).kind).toBe("failed");
    expect((await status(page)).resolution.kind).toBe("generation-required");
    // Genuine failure may restart normally. A new cancellation still requires Retry or changed answers.
    const failedRetry = await admit(admin, user, form.requestId);
    expect(
      (
        await page.request.post("/api/recommendations/cancel", {
          data: { requestId: form.requestId, workId: failedRetry.workId },
        })
      ).status(),
    ).toBe(200);
    const next = await save(page, { ...form.answers, budget: "premium" });
    expect(next.requestId).not.toBe(form.requestId);
  });
});

test.describe("real browser eviction recovery", () => {
  const collection = (page: Page) =>
    page.getByRole("region", { name: "Saved recommendation collection", exact: true });
  const notice = (page: Page) =>
    page.getByRole("region", { name: "Saved recommendation status", exact: true });

  test("returning after fourth-set eviction replaces the displayed set without generating or charging", async ({
    page,
    context,
  }) => {
    await withLocalTestData(page, async (data) => {
      const user = await owner(page, data);
      const admin = trustedClient();
      const first = await save(page, { ...answersFor(data), tripName: "Before eviction" });
      const completed = await finish(
        admin,
        await admit(admin, user, first.requestId),
        first.answers,
      );
      let posts = 0;
      let reads = 0;
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (path === "/api/recommendations/generate" && request.method() === "POST") posts++;
        if (path === "/api/recommendations/latest/content") reads++;
      });
      await page.goto("/recommendations");
      await expect(collection(page)).toContainText(first.answers.tripName);
      await expect(notice(page)).toContainText("Recommendations ready.");

      const other = await context.newPage();
      const currentFocus = await context.newCDPSession(page);
      const otherFocus = await context.newCDPSession(other);
      try {
        await currentFocus.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        await otherFocus.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        await other.goto("about:blank");
        await other.bringToFront();
        await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);

        // These trusted fixture completions exercise real LRU eviction while the page is away.
        // No browser notification is sent: the return must discover the server changes itself.
        for (let i = 1; i <= 3; i++) {
          const next = await save(page, {
            ...answersFor(data),
            tripName: `After eviction ${i}`,
            destinations: ["France"],
          });
          await finish(admin, await admit(admin, user, next.requestId), next.answers);
        }
        expect(
          await rpc(user.client, "load_my_recommendation", { p_id: completed.recommendation.id }),
        ).toBeNull();
        const charged = await balance(user);
        await page.evaluate(() => localStorage.clear());
        await page.bringToFront();
        await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
        await expect(collection(page)).toContainText("After eviction 3");
        await expect(collection(page)).not.toContainText(first.answers.tripName);
        await expect(page.getByText("France", { exact: true })).toBeVisible();
        await expect(notice(page)).toContainText("Recommendations ready.");
        expect(reads).toBe(2);
        expect(posts).toBe(0);
        expect(await balance(user)).toEqual(charged);

        await page.reload();
        await expect(collection(page)).toContainText("After eviction 3");
        await expect(notice(page)).toContainText("Recommendations ready.");
        expect(posts).toBe(0);
        expect(await balance(user)).toEqual(charged);
      } finally {
        await other.close();
        await currentFocus.detach();
      }
    });
  });

  test("an evicted content response delayed across newer saves is re-read before display", async ({
    page,
  }) => {
    await withLocalTestData(page, async (data) => {
      const user = await owner(page, data);
      const admin = trustedClient();
      const first = await save(page, { ...answersFor(data), tripName: "Delayed old collection" });
      const completed = await finish(
        admin,
        await admit(admin, user, first.requestId),
        first.answers,
      );
      let release!: () => void;
      let captured!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const arrived = new Promise<void>((resolve) => {
        captured = resolve;
      });
      let reads = 0;
      let posts = 0;
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === "/api/recommendations/generate" &&
          request.method() === "POST"
        )
          posts++;
      });
      await page.route("**/api/recommendations/latest/content", async (route) => {
        if (++reads !== 1) return route.continue();
        // Hold the actual authenticated HTTP response, rather than inventing an old payload.
        const response = await route.fetch();
        captured();
        await held;
        await route.fulfill({ response });
      });
      try {
        await page.goto("/recommendations");
        await arrived;
        for (let i = 1; i <= 3; i++) {
          const next = await save(page, {
            ...answersFor(data),
            tripName: `Newer collection ${i}`,
            destinations: ["France"],
          });
          await finish(admin, await admit(admin, user, next.requestId), next.answers);
        }
        expect(
          await rpc(user.client, "load_my_recommendation", { p_id: completed.recommendation.id }),
        ).toBeNull();
        const charged = await balance(user);
        release();
        await expect(collection(page)).toContainText("Newer collection 3");
        await expect(collection(page)).not.toContainText(first.answers.tripName);
        await expect(page.getByText("France", { exact: true })).toBeVisible();
        await expect(notice(page)).toContainText("Recommendations ready.");
        expect(reads).toBe(2);
        expect(posts).toBe(0);
        expect(await balance(user)).toEqual(charged);
      } finally {
        release();
      }
    });
  });
});

test("real history loads touch only the selected set and occurrence bookmarks survive reload and eviction", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const firstForm = await save(page, { ...answersFor(data), tripName: data.marker + " first" });
    const first = await finish(
      admin,
      await admit(admin, user, firstForm.requestId),
      firstForm.answers,
    );
    const id: string = first.recommendation.id;
    const before = await user.client
      .from("recommendation")
      .select("last_accessed_at")
      .eq("id", id)
      .single();
    expect(before.error?.code ?? null).toBeNull();
    const metadata = await page.request.get("/api/recommendations/history");
    expect(metadata.status()).toBe(200);
    expect(metadata.headers()["cache-control"]).toContain("no-store");
    const history = (await metadata.json()).history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id,
      tripName: firstForm.answers.tripName,
      destinations: firstForm.answers.destinations,
    });
    const untouched = await user.client
      .from("recommendation")
      .select("last_accessed_at")
      .eq("id", id)
      .single();
    expect(untouched.data).toEqual(before.data);
    const selected = await page.request.get("/api/recommendations/history?id=" + id);
    expect(selected.status()).toBe(200);
    expect((await selected.json()).recommendation.response).toEqual(example);
    const touched = await user.client
      .from("recommendation")
      .select("last_accessed_at")
      .eq("id", id)
      .single();
    expect(touched.data?.last_accessed_at).not.toBe(before.data?.last_accessed_at);

    const input = {
      country: "Japan",
      place: example.categories.food_and_drinks[0],
      source: { generationId: id, category: "food_and_drinks", index: 0 },
    };
    const responses = await Promise.all([
      page.request.post("/api/recommendations/bookmarks", { data: input }),
      page.request.post("/api/recommendations/bookmarks", { data: input }),
    ]);
    expect(responses.map((response) => response.status())).toEqual([200, 200]);
    const copies = await Promise.all(
      responses.map(async (response) => (await response.json()).bookmark),
    );
    expect(copies[0].id).toBe(copies[1].id);
    for (let index = 1; index <= 3; index++) {
      const form = await save(page, {
        ...firstForm.answers,
        tripName: data.marker + " next " + index,
      });
      const finished = await finish(admin, await admit(admin, user, form.requestId), form.answers);
      expect(finished.kind).toBe("completed");
    }
    expect((await page.request.get("/api/recommendations/history?id=" + id)).status()).toBe(200);
    expect(
      (await (await page.request.get("/api/recommendations/history?id=" + id)).json())
        .recommendation,
    ).toBeNull();
    const retry = await page.request.post("/api/recommendations/bookmarks", { data: input });
    expect(retry.status()).toBe(200);
    expect((await retry.json()).bookmark.id).toBe(copies[0].id);
    expect(
      (await (await page.request.get("/api/recommendations/history")).json()).history,
    ).toHaveLength(3);
    await page.goto("/recommendations");
    await page.getByRole("tab", { name: "Bookmarks 1", exact: true }).click();
    await expect(page.getByRole("list", { name: "Bookmarked places", exact: true })).toContainText(
      input.place.place_name,
    );
    await page.reload();
    await page.getByRole("tab", { name: "Bookmarks 1", exact: true }).click();
    await expect(page.getByRole("list", { name: "Bookmarked places", exact: true })).toContainText(
      input.place.personalised_reason,
    );
    const removed = await page.request.delete("/api/recommendations/bookmarks", {
      data: { id: copies[0].id },
    });
    expect(removed.status()).toBe(200);
    expect(
      (await (await page.request.get("/api/recommendations/bookmarks")).json()).bookmarks,
    ).toEqual([]);
  });
});

test("real collection operations isolate owners and retain unclassified legacy saved copies", async ({
  page,
  browser,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const admin = trustedClient();
    const form = await save(page, { ...answersFor(data), tripName: data.marker + " owner" });
    const completed = await finish(admin, await admit(admin, user, form.requestId), form.answers);
    const legacy = await rpc(user.client, "save_my_place", {
      p_country: "Japan",
      p_place: example.categories.food_and_drinks[0],
    });
    const own = await page.request.get("/api/recommendations/bookmarks");
    expect((await own.json()).bookmarks).toContainEqual({
      id: legacy.id,
      country: "Japan",
      place: example.categories.food_and_drinks[0],
      source: null,
    });
    const context = await browser.newContext({ baseURL: "http://127.0.0.1:3002" });
    try {
      const otherPage = await context.newPage();
      expect((await otherPage.request.get("/api/recommendations/bookmarks")).status()).toBe(401);
      await owner(otherPage, data);
      expect(
        (await (await otherPage.request.get("/api/recommendations/history")).json()).history,
      ).toEqual([]);
      expect(
        (await (await otherPage.request.get("/api/recommendations/bookmarks")).json()).bookmarks,
      ).toEqual([]);
      expect(
        (
          await (
            await otherPage.request.get(
              "/api/recommendations/history?id=" + completed.recommendation.id,
            )
          ).json()
        ).recommendation,
      ).toBeNull();
      const forged = await otherPage.request.post("/api/recommendations/bookmarks", {
        data: {
          country: "Japan",
          place: example.categories.food_and_drinks[0],
          source: {
            generationId: completed.recommendation.id,
            category: "food_and_drinks",
            index: 0,
          },
        },
      });
      expect(forged.status()).toBe(409);
      const deletion = await otherPage.request.delete("/api/recommendations/bookmarks", {
        data: { id: legacy.id },
      });
      expect((await deletion.json()).removed).toBe(false);
      expect(
        (await (await page.request.get("/api/recommendations/bookmarks")).json()).bookmarks,
      ).toHaveLength(1);
    } finally {
      await context.close();
    }
  });
});

test("expired generation recovers through real status/save APIs and rejects late output", async ({
  page,
}) => {
  await withLocalTestData(page, async (data) => {
    const user = await owner(page, data);
    const form = await save(page, answersFor(data));
    const admin = trustedClient();
    const attempt = await admit(admin, user, form.requestId);
    expect((await status(page)).resolution.kind).toBe("in-progress");
    expect(
      (await page.request.post("/api/trips", { data: { profile: form.answers } })).status(),
    ).toBe(409);
    const before = await balance(user);
    const db = await localTestDatabase();
    // Trusted, loopback-only arrangement; no public test controls or live provider calls.
    await db.query(`begin;
      alter table public.recommendation_request disable trigger guard_recommendation_request;
      update public.recommendation_request set work_expires_at=clock_timestamp()
        where user_id='${user.id}' and id='${form.requestId}' and work_id='${attempt.workId}';
      alter table public.recommendation_request enable trigger guard_recommendation_request;
      commit;`);
    expect((await status(page)).resolution.kind).toBe("generation-required");
    expect(await balance(user)).toEqual(before);
    expect((await finish(admin, attempt, form.answers)).kind).toBe("already-finalized");
    expect((await save(page, form.answers)).requestId).toBe(form.requestId);
    const retry = await admit(admin, user, form.requestId);
    expect(retry.workId).not.toBe(attempt.workId);
    expect((await finish(admin, retry, form.answers)).kind).toBe("completed");
    expect((await status(page)).resolution.kind).toBe("ready");
  });
});
