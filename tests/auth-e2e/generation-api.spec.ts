import { expect, test } from "@playwright/test";
import example from "../../docs/stage-2/recommendation-example.json" with { type: "json" };
import { recommendationGenerationHttpResponseSchema } from "../../src/modules/recommendations/generation-http-contract";
import { createSavedOwner } from "../support/owners";

const service = "http://127.0.0.1:54329";
const endpoint = "/api/recommendations/generate";
const requestId = "22222222-2222-4222-8222-222222222222";
const workId = "33333333-3333-4333-8333-333333333333";
const recommendation = {
  id: "44444444-4444-4444-8444-444444444444",
  createdAt: "2026-12-15T00:00:00Z",
  tripName: "Retained trip",
  response: example,
};

test.beforeEach(async ({ request }) => {
  await request.post(`${service}/__test/reset`);
});

test("an absent session cannot use generation or create an identity", async ({ request }) => {
  const response = await request.post(endpoint);
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toMatchObject({ code: "AUTH_REQUIRED" });
  const state = await (await request.get(`${service}/__test/state`)).json();
  expect(state.attempts).toBe(0);
  expect(state.rpcCalls).toEqual([]);
});

test("a cross-origin POST is rejected before resolving the authenticated owner's request", async ({
  page,
}) => {
  await createSavedOwner(page);
  const before = await (await page.request.get(`${service}/__test/state`)).json();
  const response = await page.request.post(endpoint, {
    headers: { origin: "https://untrusted.invalid" },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toMatchObject({ code: "ORIGIN_REJECTED" });
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await (await page.request.get(`${service}/__test/state`)).json()).toEqual(before);
});

test("a verified owner without a Form receives missing-profile without generation", async ({
  page,
}) => {
  // Arrange only a signed JWT from the local protocol fixture, without inserting a Form.
  const session = await (await page.request.post(`${service}/auth/v1/signup`, { data: {} })).json();
  await page.context().addCookies([
    {
      name: "sb-127-auth-token",
      value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      domain: "127.0.0.1",
      path: "/",
      sameSite: "Lax",
    },
  ]);
  const response = await page.request.post(endpoint);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ kind: "missing-profile", ownerId: session.user.id });
  const state = await (await page.request.get(`${service}/__test/state`)).json();
  expect(state.attempts).toBe(1);
  expect(state.forms).toEqual([]);
  expect(state.rpcCalls).toEqual([
    {
      name: "resolve_my_recommendation",
      params: { p_prompt_version: 1, p_response_version: 1, p_load_content: false },
    },
  ]);
});

for (const kind of ["ready", "in-progress"] as const) {
  test(`repeated ${kind} HTTP requests reuse the verified saved work and ignore forged input`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    const resolution =
      kind === "ready" ? { kind, requestId, recommendation } : { kind, requestId, workId };
    await page.request.post(`${service}/__test/resolution`, {
      data: { ownerId: owner.id, resolution },
    });
    const before = await (await page.request.get(`${service}/__test/state`)).json();
    for (let count = 0; count < 2; count++) {
      const response = await page.request.post(`${endpoint}?ownerId=forged`, {
        data: {
          ownerId: workId,
          requestId: workId,
          profile: { budget: "premium" },
          refundTokens: 30000,
        },
      });
      expect(response.status()).toBe(kind === "ready" ? 200 : 202);
      const value = await response.json();
      expect(recommendationGenerationHttpResponseSchema.safeParse(value).success).toBe(true);
      expect(value).toEqual({ ...resolution, ownerId: owner.id });
      expect(response.headers()["cache-control"]).toBe("no-store");
    }
    const after = await (await page.request.get(`${service}/__test/state`)).json();
    expect(after.attempts).toBe(before.attempts);
    expect(after.forms).toEqual(before.forms);
    expect(after.recommendations).toEqual(before.recommendations);
    const calls = after.rpcCalls.slice(before.rpcCalls.length);
    expect(calls).toHaveLength(6);
    expect(calls.every(({ name }: { name: string }) => name === "resolve_my_recommendation")).toBe(
      true,
    );
    expect(
      calls.map(({ params }: { params: { p_load_content: boolean } }) => params.p_load_content),
    ).toEqual([false, true, false, false, true, false]);
  });
}

test("disabled external generation configuration returns a scoped counting failure without reservation", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  const response = await page.request.post(endpoint);
  expect(response.status()).toBe(503);
  const value = await response.json();
  expect(recommendationGenerationHttpResponseSchema.safeParse(value).success).toBe(true);
  expect(value).toMatchObject({ kind: "token-count-failed", ownerId: owner.id });
  const state = await (await page.request.get(`${service}/__test/state`)).json();
  expect(state.attempts).toBe(1);
  expect(
    state.rpcCalls.every(({ name }: { name: string }) =>
      [
        "insert_or_update_form",
        "resolve_my_recommendation",
        "load_my_form_for_preparation",
      ].includes(name),
    ),
  ).toBe(true);
  expect(
    state.rpcCalls.filter(({ name }: { name: string }) => name === "load_my_form_for_preparation"),
  ).toEqual([
    { name: "load_my_form_for_preparation", params: { p_expected_request_id: value.requestId } },
  ]);
  expect(state.forms[0].json).toEqual(owner.answers);
});

test("GET cannot start generation", async ({ request }) => {
  expect((await request.get(endpoint)).status()).toBe(405);
  const state = await (await request.get(`${service}/__test/state`)).json();
  expect(state.attempts).toBe(0);
  expect(state.rpcCalls).toEqual([]);
});
