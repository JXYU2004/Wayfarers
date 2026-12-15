import { expect, test, type Page, type Route } from "@playwright/test";
import { createOwner, createSavedOwner } from "../support/owners";
import { collection, currentRequestId } from "../support/recommendations";
import { unfinishedDraft } from "../fixtures";
import { seedDraft, storedDrafts } from "../support/drafts";

const service = "http://127.0.0.1:54329";
const workId = "83000000-0000-4000-8000-000000000001";
const old = {
  ...collection,
  id: "71000000-0000-4000-8000-000000000001",
  tripName: "Earlier saved trip",
  createdAt: "2026-12-01T08:00:00Z",
};
const statusRegion = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation status", exact: true });
const displayRegion = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation collection", exact: true });
async function state(page: Page) {
  return (await page.request.get(`${service}/__test/state`)).json();
}
async function classify(page: Page, ownerId: string, resolution: unknown) {
  await page.request.post(`${service}/__test/resolution`, { data: { ownerId, resolution } });
}
async function results(page: Page, ownerId: string, values = [collection]) {
  await page.request.post(`${service}/__test/recommendations`, {
    data: {
      recommendations: values.map((value) => ({
        id: value.id,
        user_id: ownerId,
        trip_name: value.tripName,
        created_at: value.createdAt,
        last_accessed_at: "2026-12-01T00:00:00Z",
        response: value.response,
      })),
    },
  });
}
async function finish(
  page: Page,
  ownerId: string,
  requestId = currentRequestId,
  values = [collection],
) {
  await results(page, ownerId, values);
  await classify(page, ownerId, { kind: "ready", requestId, recommendation: collection });
}
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
let posts: number;
let saves: number;
test.beforeEach(async ({ page }) => {
  await page.request.post(`${service}/__test/reset`);
  posts = 0;
  saves = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/trips" && request.method() === "POST") saves++;
  });
  // Every workflow scenario controls this endpoint. Never reach a paid provider.
  await page.route("**/api/recommendations/generate", (route) => {
    posts++;
    return route.fulfill({ status: 500, json: {} });
  });
});
test.afterEach(async ({ page }) => {
  const current = await state(page);
  expect(
    current.rpcCalls.some(({ name }: { name: string }) => /admit|finalize|refund/.test(name)),
  ).toBe(false);
});
async function generation(page: Page, handle: (route: Route) => Promise<unknown>) {
  await page.route("**/api/recommendations/generate", async (route) => {
    posts++;
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toBeNull();
    await handle(route);
  });
}
async function requestRecord(page: Page, ownerId: string) {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    `wayfarers:recommendation-request:v1:${ownerId}`,
  );
}

test("first confirmed save generates automatically, preserves draft cleanup/name notice and refreshes real content", async ({
  page,
}) => {
  const owner = await createOwner(page);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await page.goto("/?edit=preferences");
  await expect(page.locator("#tripName")).toBeEnabled();
  await seedDraft(page, unfinishedDraft());
  await page.reload();
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  const pending = gate();
  await generation(page, async (route) => {
    await pending.promise;
    await finish(page, owner.id);
    await route.fulfill({
      json: {
        kind: "ready",
        ownerId: owner.id,
        requestId: currentRequestId,
        recommendation: collection,
      },
    });
  });
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(statusRegion(page)).toContainText("Creating recommendations");
  await expect(statusRegion(page)).toHaveAttribute("aria-busy", "true");
  expect(posts).toBe(1);
  expect(await storedDrafts(page)).toEqual([]);
  await expect(page.getByText("Your trip has been saved as Spring holiday.")).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  pending.release();
  await expect(displayRegion(page)).toContainText(collection.tripName);
  await expect(page.locator("#rail-nature")).toContainText(
    collection.response.categories.nature_and_scenery[0].personalised_reason,
  );
  expect(saves).toBe(1);
  expect(await requestRecord(page, owner.id)).toMatchObject({
    kind: "ready",
    currentRequestId,
    completedRequestId: currentRequestId,
    resolvedGenerationId: collection.id,
  });
  const current = await state(page);
  expect(
    current.rpcCalls.filter(
      ({ name }: { name: string }) => name === "read_my_latest_recommendation",
    ),
  ).toHaveLength(2);
  await page.reload();
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(posts).toBe(1);
  expect(saves).toBe(1);
});

test("changed work keeps older cards visible and successful completion reselects newest instead of POST content", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  const pending = gate();
  await generation(page, async (route) => {
    await pending.promise;
    await finish(page, owner.id, currentRequestId, [old, collection]);
    // Even a valid current completion payload is not the newest-created query.
    await route.fulfill({
      json: { kind: "ready", ownerId: owner.id, requestId: currentRequestId, recommendation: old },
    });
  });
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Creating recommendations");
  await expect(displayRegion(page)).toContainText(old.tripName);
  await expect(statusRegion(page)).toContainText("does not include your latest saved changes");
  expect(await requestRecord(page, owner.id)).toMatchObject({
    kind: "generation-required",
    completedRequestId: null,
  });
  await page.locator("#toggle-food").click();
  await page.locator("#toggle-food").click();
  expect(posts).toBe(1);
  pending.release();
  await expect(displayRegion(page)).toContainText(collection.tripName);
  await expect(displayRegion(page)).not.toContainText(old.tripName);
  expect(saves).toBe(0);
});

test("existing pending work is observed to ready without any generation POST", async ({ page }) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "in-progress", requestId: currentRequestId, workId });
  await generation(page, async (route) => {
    await route.abort();
  });
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Checking the existing work");
  await expect(displayRegion(page)).toContainText(old.tripName);
  await finish(page, owner.id);
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(posts).toBe(0);
  const current = await state(page);
  expect(
    current.rpcCalls
      .filter(({ name }: { name: string }) => name === "resolve_my_recommendation")
      .every(({ params }: { params: { p_load_content: boolean } }) => !params.p_load_content),
  ).toBe(true);
});

test("pending wait is bounded and explicit status retry cannot start generation", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await classify(page, owner.id, { kind: "in-progress", requestId: currentRequestId, workId });
  await page.clock.install();
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Checking the existing work");
  await page.clock.fastForward(61_000);
  await expect(statusRegion(page)).toContainText("Automatic status checks have paused");
  const before = (await state(page)).rpcCalls.length;
  await page.clock.fastForward(61_000);
  expect((await state(page)).rpcCalls).toHaveLength(before);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await statusRegion(page)
    .getByRole("button", { name: "Check recommendation status", exact: true })
    .click();
  await expect(statusRegion(page)).toContainText("You can retry generation");
  expect(posts).toBe(0);
});

for (const older of [false, true])
  for (const resetAt of [null, "2026-12-22T08:00:00Z"]) {
    test(`quota keeps ${older ? "older results" : "the empty display"} readable with ${resetAt ? "known" : "unavailable"} reset`, async ({
      page,
    }) => {
      const owner = await createSavedOwner(page);
      if (older) await results(page, owner.id, [old]);
      await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
      await generation(page, async (route) =>
        route.fulfill({
          status: 429,
          json: {
            kind: "allowance-exhausted",
            ownerId: owner.id,
            requestId: currentRequestId,
            resetAt,
          },
        }),
      );
      await page.goto("/recommendations");
      await expect(statusRegion(page)).toContainText("allowance is currently insufficient");
      await expect(statusRegion(page)).toContainText(
        resetAt ? "Next allowance reset:" : "next reset time is unavailable",
      );
      if (resetAt) await expect(statusRegion(page)).toContainText("2026");
      if (older) {
        await expect(displayRegion(page)).toContainText(old.tripName);
        await expect(statusRegion(page)).toContainText(
          "does not include your latest saved changes",
        );
      }
      expect(await requestRecord(page, owner.id)).toMatchObject({
        kind: "allowance-exhausted",
        completedRequestId: null,
      });
      await statusRegion(page).getByRole("button", { name: "Check recommendation status" }).click();
      await expect(statusRegion(page)).toContainText("You can retry generation");
      expect(posts).toBe(1);
      expect(saves).toBe(0);
    });
  }

for (const failure of ["generation-failed", "token-count-failed"] as const) {
  test(`${failure} preserves profile/old cards and explicit retry succeeds without saving again`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await results(page, owner.id, [old]);
    await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
    await generation(page, async (route) => {
      if (posts === 1)
        return route.fulfill({
          status: failure === "generation-failed" ? 502 : 503,
          json: { kind: failure, ownerId: owner.id, requestId: currentRequestId },
        });
      await finish(page, owner.id);
      return route.fulfill({
        json: {
          kind: "ready",
          ownerId: owner.id,
          requestId: currentRequestId,
          recommendation: collection,
        },
      });
    });
    await page.goto("/recommendations");
    const retry = statusRegion(page).getByRole("button", {
      name: "Retry generating recommendations",
      exact: true,
    });
    await expect(retry).toBeVisible();
    await expect(displayRegion(page)).toContainText(old.tripName);
    const before = await state(page);
    await retry.click();
    await expect(displayRegion(page)).toContainText(collection.tripName);
    expect((await state(page)).forms).toEqual(before.forms);
    expect(posts).toBe(2);
    expect(saves).toBe(0);
  });
}

for (const failure of ["network", "malformed", "temporary"] as const) {
  test(`${failure} generation response rechecks status before offering any repeat POST`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
    await generation(page, async (route) =>
      failure === "network"
        ? route.abort()
        : route.fulfill({
            status: failure === "temporary" ? 503 : 200,
            json:
              failure === "temporary" ? { code: "AUTH_UNAVAILABLE", message: "Unavailable" } : {},
          }),
    );
    await page.goto("/recommendations");
    await expect(statusRegion(page)).toContainText("couldn’t confirm generation");
    expect(posts).toBe(1);
    expect(
      (await state(page)).rpcCalls.filter(
        ({ name }: { name: string }) => name === "resolve_my_recommendation",
      ),
    ).toHaveLength(3);
    await expect(
      statusRegion(page).getByRole("button", { name: "Retry generating recommendations" }),
    ).toHaveCount(0);
    await statusRegion(page).getByRole("button", { name: "Check recommendation status" }).click();
    await expect(statusRegion(page)).toContainText("You can retry generation");
    expect(posts).toBe(1);
  });
}

test("ambiguous response after server completion recovers through metadata and newest content", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await generation(page, async (route) => {
    await finish(page, owner.id);
    await route.abort();
  });
  await page.goto("/recommendations");
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(posts).toBe(1);
  expect(await requestRecord(page, owner.id)).toMatchObject({
    kind: "ready",
    completedRequestId: currentRequestId,
  });
});

test("a successful empty completion remains completed rather than generating again", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  const empty = structuredClone(collection);
  for (const key of Object.keys(
    empty.response.categories,
  ) as (keyof typeof empty.response.categories)[])
    empty.response.categories[key] = [];
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await generation(page, async (route) => {
    await finish(page, owner.id, currentRequestId, [empty]);
    await route.fulfill({
      json: {
        kind: "ready",
        ownerId: owner.id,
        requestId: currentRequestId,
        recommendation: empty,
      },
    });
  });
  await page.goto("/recommendations");
  await expect(page.getByText(/This saved collection contains no places/)).toBeVisible();
  await expect(page.locator("main section")).toHaveCount(8);
  await page.reload();
  await expect(page.getByText(/This saved collection contains no places/)).toBeVisible();
  expect(posts).toBe(1);
});

test("lost session during generation hides old content and does not replace the identity", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await generation(page, async (route) =>
    route.fulfill({ status: 401, json: { code: "AUTH_REQUIRED", message: "Session lost" } }),
  );
  await page.goto("/recommendations");
  await expect(page.getByText(/Your browser session could not be verified/)).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
  expect((await state(page)).attempts).toBe(1);
  expect(posts).toBe(1);
});

test("a generation POST returning existing work is followed without a second POST", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await generation(page, async (route) => {
    await classify(page, owner.id, { kind: "in-progress", requestId: currentRequestId, workId });
    await route.fulfill({
      status: 202,
      json: { kind: "in-progress", ownerId: owner.id, requestId: currentRequestId, workId },
    });
  });
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Checking the existing work");
  await finish(page, owner.id);
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(posts).toBe(1);
});

test("pending status failure keeps old cards and retry checks status without generating", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "in-progress", requestId: currentRequestId, workId });
  let reads = 0;
  await page.route("**/api/recommendations/resolve", (route) =>
    ++reads > 2 ? route.fulfill({ status: 502, json: {} }) : route.continue(),
  );
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("couldn’t check your saved recommendations");
  await expect(displayRegion(page)).toContainText(old.tripName);
  await page.unroute("**/api/recommendations/resolve");
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await statusRegion(page)
    .getByRole("button", { name: "Retry checking recommendations", exact: true })
    .click();
  await expect(statusRegion(page)).toContainText("You can retry generation");
  expect(posts).toBe(0);
  expect(
    (await state(page)).rpcCalls.filter(
      ({ name }: { name: string }) => name === "read_my_latest_recommendation",
    ),
  ).toHaveLength(1);
});

test("leaving the active page stops pending observations", async ({ page }) => {
  const owner = await createSavedOwner(page);
  await classify(page, owner.id, { kind: "in-progress", requestId: currentRequestId, workId });
  await page.clock.install();
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Checking the existing work");
  await page.getByRole("link", { name: "Wayfarers trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/\/\?edit=preferences$/);
  const before = (await state(page)).rpcCalls.filter(
    ({ name }: { name: string }) => name === "resolve_my_recommendation",
  );
  await page.clock.fastForward(120_000);
  expect(
    (await state(page)).rpcCalls.filter(
      ({ name }: { name: string }) => name === "resolve_my_recommendation",
    ),
  ).toEqual(before);
  expect(posts).toBe(0);
});

test("completion between the opening content read and final proof refreshes newest content without POST", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  let observations = 0;
  await page.route("**/api/recommendations/resolve", (route) =>
    ++observations === 1
      ? route.fulfill({
          json: {
            ownerId: owner.id,
            resolution: { kind: "generation-required", requestId: currentRequestId },
          },
        })
      : route.continue(),
  );
  let reads = 0;
  await page.route("**/api/recommendations/latest/content", async (route) => {
    if (++reads !== 1) return route.continue();
    const earlier = await route.fetch();
    await finish(page, owner.id);
    await route.fulfill({ response: earlier });
  });
  await page.goto("/recommendations");
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(reads).toBe(2);
  expect(posts).toBe(0);
  expect(await requestRecord(page, owner.id)).toMatchObject({
    kind: "ready",
    completedRequestId: currentRequestId,
  });
});

test("owner change during pending observation ends checking and offers explicit recovery", async ({
  page,
}) => {
  const first = await createSavedOwner(page);
  await results(page, first.id, [old]);
  await classify(page, first.id, { kind: "in-progress", requestId: currentRequestId, workId });
  await page.goto("/recommendations");
  await expect(statusRegion(page)).toContainText("Checking the existing work");
  await expect(displayRegion(page)).toContainText(old.tripName);
  const second = await createSavedOwner(page, { ...first.answers, destinations: ["France"] });
  await classify(page, second.id, { kind: "generation-required", requestId: workId });
  const profileNotice = page.getByRole("region", { name: "Saved trip preferences", exact: true });
  await expect(profileNotice).toContainText("Your browser identity changed");
  await expect(statusRegion(page)).toHaveCount(0);
  await expect(displayRegion(page)).toHaveCount(0);
  await expect(page.locator("article")).toHaveCount(0);
  await profileNotice.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
  await expect(statusRegion(page)).toContainText("You can retry generation");
  expect((await state(page)).attempts).toBe(2);
  expect(posts).toBe(0);
  expect(saves).toBe(0);
});

test("content read retry keeps observing a counting generation without another POST", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await results(page, owner.id, [old]);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  let reads = 0;
  await page.route("**/api/recommendations/latest/content", (route) =>
    ++reads === 1 ? route.fulfill({ status: 502, json: {} }) : route.continue(),
  );
  const pending = gate();
  await generation(page, async (route) => {
    await pending.promise;
    await finish(page, owner.id, currentRequestId, [old, collection]);
    await route.fulfill({
      json: {
        kind: "ready",
        ownerId: owner.id,
        requestId: currentRequestId,
        recommendation: collection,
      },
    });
  });
  await page.goto("/recommendations");
  try {
    await expect(statusRegion(page)).toContainText("Creating recommendations");
    await page.getByRole("button", { name: "Retry loading recommendations", exact: true }).click();
    await expect(displayRegion(page)).toContainText(old.tripName);
    await expect(statusRegion(page)).toContainText("Creating recommendations");
    expect(posts).toBe(1);
  } finally {
    pending.release();
  }
  await expect(displayRegion(page)).toContainText(collection.tripName);
  expect(reads).toBe(3);
  expect(posts).toBe(1);
  expect(saves).toBe(0);
});
