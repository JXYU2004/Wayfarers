import { expect, test, type Page } from "@playwright/test";
import response from "../../docs/stage-2/recommendation-example.json" with { type: "json" };
import type { RecommendationResolution } from "../../src/modules/recommendations/resolution-contract";
import type { RecommendationRequestState } from "../../src/lib/recommendations/request-state";
import { unfinishedDraft, validProfile, confirmedProfile, userId } from "../fixtures";
import { latestDraft, seedDraft, storedDrafts } from "../support/drafts";

const SERVICE = "http://127.0.0.1:54329";
const EDITOR = "/?edit=preferences";
const prefix = "wayfarers:recommendation-request:v1:";
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const c = "33333333-3333-4333-8333-333333333333";
const generation = "44444444-4444-4444-8444-444444444444";
const ready = (requestId = a): RecommendationResolution => ({
  kind: "ready",
  requestId,
  recommendation: {
    id: generation,
    createdAt: "2026-12-13T12:00:00Z",
    tripName: "Saved trip",
    response,
  },
});
const notice = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation status", exact: true });
async function fixture(page: Page) {
  return (await page.request.get(`${SERVICE}/__test/state`)).json();
}
async function requestState(page: Page): Promise<RecommendationRequestState> {
  const ownerId = (await fixture(page)).users[0].id;
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), prefix + ownerId);
}
async function control(page: Page, initial: RecommendationResolution) {
  let body: unknown = initial;
  let status = 200;
  let count = 0;
  let current = initial;
  await page.route("**/api/recommendations/resolve", async (route) => {
    if (route.request().method() === "GET") {
      const ownerId = (await fixture(page)).users[0].id;
      const resolution =
        current.kind === "ready"
          ? {
              ...current,
              recommendation: {
                id: current.recommendation.id,
                createdAt: current.recommendation.createdAt,
                tripName: current.recommendation.tripName,
              },
            }
          : current;
      return route.fulfill({ json: { ownerId, resolution } });
    }
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toBeNull();
    count++;
    return route.fulfill({ status, json: body });
  });
  return {
    calls: () => count,
    reply(value: unknown, code = 200) {
      body = value;
      status = code;
      if (code === 200 && value && typeof value === "object" && "kind" in value)
        current = value as RecommendationResolution;
    },
  };
}
async function save(page: Page, text: string) {
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(notice(page).getByRole("status")).toContainText(text);
  return requestState(page);
}
async function edit(page: Page, budget?: "midrange" | "premium") {
  await page.getByRole("link", { name: "Wayfarers trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/\/\?edit=preferences$/);
  await expect(page.getByRole("heading", { name: "Review your trip", exact: true })).toBeVisible();
  if (budget) {
    await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
    await page.getByText(budget === "premium" ? "Premium" : "Mid-range", { exact: true }).click();
    await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  }
}
let forbidden: string[] = [];
test.beforeEach(async ({ page }) => {
  forbidden = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/api\/recommendations\/(?:generate|latest\/content)/.test(path)) forbidden.push(path);
  });
  await page.request.post(`${SERVICE}/__test/reset`);
  await page.goto(EDITOR);
  await expect(page.locator("#tripName")).toBeEnabled();
  await seedDraft(page, unfinishedDraft());
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Save travel profile", exact: true }),
  ).toBeEnabled();
});
test.afterEach(async ({ page }) => {
  expect(forbidden).toEqual([]);
  const state = await fixture(page);
  expect(state.attempts).toBeLessThanOrEqual(1);
  expect(
    state.rpcCalls.every(({ name }: { name: string }) =>
      [
        "insert_or_update_form",
        "load_my_form",
        "read_my_latest_recommendation",
        "resolve_my_recommendation",
      ].includes(name),
    ),
  ).toBe(true);
});

test("confirmed save navigates, resolves, records verified owner/IDs and preserves the confirmed-name notice", async ({
  page,
}) => {
  const server = await control(page, ready());
  const stored = await save(page, "Completed recommendations were found");
  expect(stored).toEqual({
    version: 1,
    ownerId: (await fixture(page)).users[0].id,
    kind: "ready",
    currentRequestId: a,
    completedRequestId: a,
    resolvedGenerationId: generation,
  });
  expect(server.calls()).toBe(1);
  expect(await storedDrafts(page)).toEqual([]);
  await expect(page.getByText("Your trip has been saved as Spring holiday.")).toBeVisible();
  expect(Object.keys(stored).sort()).toEqual([
    "completedRequestId",
    "currentRequestId",
    "kind",
    "ownerId",
    "resolvedGenerationId",
    "version",
  ]);
});

test("unchanged completed saves reuse server request/result IDs despite replacing the Form", async ({
  page,
}) => {
  const server = await control(page, ready());
  const first = await save(page, "Completed recommendations were found");
  const formId = (await fixture(page)).forms[0].form_id;
  await edit(page);
  expect(await save(page, "Completed recommendations were found")).toEqual(first);
  expect((await fixture(page)).forms[0].form_id).not.toBe(formId);
  expect(server.calls()).toBe(2);
});

test("A to B to A follows three server requests and an older completion never clears new pending work", async ({
  page,
}) => {
  const server = await control(page, ready(a));
  await save(page, "Completed recommendations were found");
  await edit(page, "premium");
  server.reply({ kind: "generation-required", requestId: b });
  const second = await save(page, "Recommendations are not ready yet");
  expect(second.currentRequestId).toBe(b);
  expect(second.completedRequestId).toBe(a);
  await edit(page, "midrange");
  server.reply({ kind: "generation-required", requestId: c });
  const third = await save(page, "Recommendations are not ready yet");
  expect(third).toMatchObject({
    kind: "generation-required",
    currentRequestId: c,
    completedRequestId: a,
    resolvedGenerationId: generation,
  });
  expect(server.calls()).toBe(3);
  expect((await fixture(page)).forms[0].json.budget).toBe("midrange");
});

test("unchanged pending work remains unresolved without polling, generation or a second reservation", async ({
  page,
}) => {
  const server = await control(page, { kind: "in-progress", requestId: b, workId: c });
  const pending = await save(page, "are in progress");
  expect(pending).toMatchObject({
    kind: "in-progress",
    currentRequestId: b,
    completedRequestId: null,
  });
  await edit(page);
  expect(await save(page, "are in progress")).toEqual(pending);
  await page.locator("h1").click();
  expect(server.calls()).toBe(2);
});

test("unsaved edits only update survey drafts and never invalidate or resolve recommendation state", async ({
  page,
}) => {
  const server = await control(page, ready());
  const complete = await save(page, "Completed recommendations were found");
  await edit(page, "premium");
  await expect.poll(async () => (await latestDraft(page))?.profile.budget).toBe("premium");
  expect(await requestState(page)).toEqual(complete);
  expect(server.calls()).toBe(1);
  expect((await fixture(page)).forms[0].json.budget).toBe("midrange");
  await expect(page).toHaveURL(/\/\?edit=preferences$/);
});

for (const failure of ["failed", "unconfirmed", "wrong owner"] as const) {
  test(`a ${failure} save retains the editor and recoverable draft without a handoff`, async ({
    page,
  }) => {
    const server = await control(page, ready());
    await page.route("**/api/trips", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      return route.fulfill(
        failure === "failed"
          ? { status: 502, json: { message: "Save unavailable" } }
          : {
              json: {
                profile:
                  failure === "unconfirmed" ? null : confirmedProfile(validProfile(), userId),
              },
            },
      );
    });
    await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/\?edit=preferences$/);
    expect((await latestDraft(page))?.profile).toEqual(validProfile());
    expect(server.calls()).toBe(0);
    expect(
      await page.evaluate(
        (prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)),
        prefix,
      ),
    ).toEqual([]);
  });
}

for (const failure of ["storage failure", "invalid response"] as const) {
  test(`${failure} after a changed save cannot leave an old completion clean and offers retry`, async ({
    page,
  }) => {
    const server = await control(page, ready());
    await save(page, "Completed recommendations were found");
    await edit(page, "premium");
    server.reply(
      failure === "storage failure" ? { code: "RECOMMENDATIONS_UNAVAILABLE" } : {},
      failure === "storage failure" ? 502 : 200,
    );
    const checking = await save(
      page,
      failure === "storage failure" ? "couldn’t check" : "couldn’t confirm",
    );
    expect(checking).toMatchObject({
      kind: "lookup-failed",
      currentRequestId: null,
      completedRequestId: a,
    });
    expect(await storedDrafts(page)).toEqual([]);
    server.reply({ kind: "generation-required", requestId: b });
    await notice(page)
      .getByRole("button", { name: "Retry checking recommendations", exact: true })
      .click();
    await expect(notice(page).getByRole("status")).toContainText(
      "Recommendations are not ready yet",
    );
    expect(await requestState(page)).toMatchObject({
      kind: "generation-required",
      currentRequestId: b,
      completedRequestId: a,
    });
    expect(server.calls()).toBe(3);
  });
}

test("a missing profile resolution does not invent a completed request", async ({ page }) => {
  await control(page, { kind: "missing-profile" });
  expect(await save(page, "saved trip preferences are unavailable")).toMatchObject({
    kind: "missing-profile",
    currentRequestId: null,
    completedRequestId: null,
    resolvedGenerationId: null,
  });
});
