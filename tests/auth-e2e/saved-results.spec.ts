import { expect, test, type Page } from "@playwright/test";
import { createOwner, createSavedOwner } from "../support/owners";
import { collection, currentRequestId, unavailableGeneration } from "../support/recommendations";

const service = "http://127.0.0.1:54329";
const oldId = "71000000-0000-4000-8000-000000000001";
const collectionRegion = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation collection", exact: true });
const readNotice = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendations", exact: true });
async function state(page: Page) {
  return (await page.request.get(`${service}/__test/state`)).json();
}
function row(ownerId: string, changes = {}) {
  return {
    id: collection.id,
    user_id: ownerId,
    created_at: collection.createdAt,
    last_accessed_at: "2026-12-01T00:00:00Z",
    trip_name: collection.tripName,
    response: collection.response,
    ...changes,
  };
}
async function seed(page: Page, recommendations: ReturnType<typeof row>[]) {
  await page.request.post(`${service}/__test/recommendations`, { data: { recommendations } });
}
async function classify(page: Page, ownerId: string, resolution: unknown) {
  await page.request.post(`${service}/__test/resolution`, { data: { ownerId, resolution } });
}
let forbidden: string[] = [];
let generationCalls: () => number;
test.beforeEach(async ({ page }) => {
  await page.request.post(`${service}/__test/reset`);
  forbidden = [];
  generationCalls = await unavailableGeneration(page);
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/recommendations/resolve" && request.method() !== "GET") forbidden.push(path);
  });
});
test.afterEach(async ({ page }) => {
  expect(forbidden).toEqual([]);
  expect(generationCalls()).toBeLessThanOrEqual(2);
  const current = await state(page);
  expect(
    current.rpcCalls.every(({ name }: { name: string }) =>
      [
        "insert_or_update_form",
        "load_my_form",
        "resolve_my_recommendation",
        "read_my_latest_recommendation",
      ].includes(name),
    ),
  ).toBe(true);
  expect(
    current.rpcCalls
      .filter(({ name }: { name: string }) => name === "resolve_my_recommendation")
      .every(({ params }: { params: { p_load_content: boolean } }) => !params.p_load_content),
  ).toBe(true);
});

for (const tied of [false, true]) {
  test(`opening and refresh select newest creation with ${tied ? "UUID ties" : "opposite access order"}`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    const older = row(owner.id, {
      id: tied ? "91000000-0000-4000-8000-000000000001" : oldId,
      trip_name: "Recently viewed other trip",
      created_at: tied ? collection.createdAt : "2026-12-01T08:00:00Z",
      last_accessed_at: "2099-01-01T00:00:00Z",
    });
    await seed(page, [older, row(owner.id)]);
    await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
    for (const refresh of [false, true]) {
      if (refresh) await page.reload();
      else await page.goto("/recommendations");
      await expect(collectionRegion(page)).toContainText(collection.tripName);
      await expect(collectionRegion(page).locator("time")).toHaveAttribute(
        "datetime",
        collection.createdAt,
      );
      await expect(page.getByText(/Japan sample collection/)).toHaveCount(0);
      await expect(
        page.getByRole("heading", {
          name: collection.response.categories.nature_and_scenery[0].place_name,
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.locator("#rail-nature")).toContainText(
        collection.response.categories.nature_and_scenery[0].personalised_reason,
      );
      const current = await state(page);
      expect(current.recommendations.find(({ id }: { id: string }) => id === older.id)).toEqual(
        older,
      );
      expect(
        current.recommendations.find(({ id }: { id: string }) => id === collection.id)
          .last_accessed_at,
      ).not.toBe("2026-12-01T00:00:00Z");
      expect(
        current.rpcCalls.filter(
          ({ name }: { name: string }) => name === "read_my_latest_recommendation",
        ),
      ).toHaveLength(refresh ? 2 : 1);
      expect(current.attempts).toBe(1);
      const requestState = await page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)!),
        `wayfarers:recommendation-request:v1:${owner.id}`,
      );
      expect(requestState).toMatchObject({
        kind: "generation-required",
        currentRequestId,
        completedRequestId: null,
      });
    }
  });
}

test("retained results are readable without a current Form or usable generation allowance", async ({
  page,
}) => {
  const owner = await createOwner(page);
  await seed(page, [row(owner.id)]);
  // A hypothetical generation request would be quota-blocked; display must never make it.
  await page.route("**/api/recommendations/generate", (route) =>
    route.fulfill({ status: 429, json: { kind: "allowance-exhausted", resetAt: null } }),
  );
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.getByText(/No saved trip profile was found/)).toBeVisible();
  await expect(page.locator("main section")).toHaveCount(8);
  await page.locator("#toggle-food").click();
  await expect(page.locator("#rail-food")).toContainText(
    collection.response.categories.food_and_drinks[0].personalised_reason,
  );
  expect((await state(page)).forms).toEqual([]);
  expect((await state(page)).attempts).toBe(1);
  expect(generationCalls()).toBe(0);
});

test("profile read failure does not hide retained content and profile retry does not touch LRU again", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await seed(page, [row(owner.id)]);
  await page.request.post(`${service}/__test/failure`, { data: { read: true } });
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.getByText(/We couldn’t load your saved profile/)).toBeVisible();
  const before = await state(page);
  await page.request.post(`${service}/__test/failure`, { data: { read: false } });
  await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  await expect(page.getByText("Your trip: Japan · Italy", { exact: true })).toBeVisible();
  const after = await state(page);
  expect(after.recommendations).toEqual(before.recommendations);
  expect(
    after.rpcCalls.filter(({ name }: { name: string }) => name === "read_my_latest_recommendation"),
  ).toHaveLength(1);
});

test("a valid completed empty collection is distinct from missing results and does not start work", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  const empty = structuredClone(collection);
  for (const key of Object.keys(
    empty.response.categories,
  ) as (keyof typeof empty.response.categories)[])
    empty.response.categories[key] = [];
  await seed(page, [row(owner.id, { response: empty.response })]);
  await classify(page, owner.id, {
    kind: "ready",
    requestId: currentRequestId,
    recommendation: empty,
  });
  await page.goto("/recommendations");
  await expect(readNotice(page)).toContainText("This saved collection contains no places");
  await expect(page.locator("main section")).toHaveCount(8);
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.locator("#places-food")).toContainText(
    "There are no places in this category yet",
  );
  const current = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    `wayfarers:recommendation-request:v1:${owner.id}`,
  );
  expect(current).toMatchObject({
    kind: "ready",
    currentRequestId,
    resolvedGenerationId: empty.id,
  });
});

test("retrying current request status preserves displayed content without another LRU touch", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await seed(page, [row(owner.id)]);
  await classify(page, owner.id, { kind: "generation-required", requestId: currentRequestId });
  await page.request.post(`${service}/__test/failure`, { data: { read: true } });
  let statusUnavailable = false;
  await page.route("**/api/recommendations/resolve", (route) =>
    statusUnavailable ? route.fulfill({ status: 502, json: {} }) : route.continue(),
  );
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  const before = await state(page);
  await page.request.post(`${service}/__test/failure`, { data: { read: false } });
  statusUnavailable = true;
  await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  const statusNotice = page.getByRole("region", {
    name: "Saved recommendation status",
    exact: true,
  });
  await expect(statusNotice).toContainText("We couldn’t check your saved recommendations");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  statusUnavailable = false;
  await statusNotice
    .getByRole("button", { name: "Retry checking recommendations", exact: true })
    .click();
  await expect(statusNotice).toContainText("Recommendations are not ready yet");
  const after = await state(page);
  expect(after.recommendations).toEqual(before.recommendations);
  expect(
    after.rpcCalls.filter(({ name }: { name: string }) => name === "read_my_latest_recommendation"),
  ).toHaveLength(1);
  expect(after.forms).toEqual(before.forms);
});

test("no retained results is explicit and never replaced with static cards", async ({ page }) => {
  await createSavedOwner(page);
  await page.goto("/recommendations");
  await expect(readNotice(page)).toContainText("No saved recommendations were found");
  await expect(page.locator("article")).toHaveCount(0);
  await expect(page.locator("main section")).toHaveCount(0);
  await expect(page.getByText(/Japan sample collection|Kuromon Ichiba/)).toHaveCount(0);
});

for (const failure of ["storage", "malformed", "network"] as const) {
  test(`${failure} content failure is not empty history and read retry uses no profile save or generation`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await seed(page, [row(owner.id)]);
    let failing = true;
    await page.route("**/api/recommendations/latest/content", (route) =>
      !failing
        ? route.continue()
        : failure === "network"
          ? route.abort()
          : route.fulfill({
              status: failure === "storage" ? 502 : 200,
              json:
                failure === "storage" ? {} : { recommendation: { ...collection, response: {} } },
            }),
    );
    await page.goto("/recommendations");
    await expect(readNotice(page)).toContainText(/couldn’t|failed/);
    await expect(readNotice(page)).not.toContainText("No saved recommendations");
    await expect(page.locator("article")).toHaveCount(0);
    const before = await state(page);
    failing = false;
    await readNotice(page)
      .getByRole("button", { name: "Retry loading recommendations", exact: true })
      .click();
    await expect(collectionRegion(page)).toContainText(collection.tripName);
    const after = await state(page);
    expect(after.forms).toEqual(before.forms);
    expect(after.attempts).toBe(before.attempts);
    expect(
      after.rpcCalls.filter(({ name }: { name: string }) => name === "insert_or_update_form"),
    ).toHaveLength(1);
  });
}

test("the current request's ready identity cannot replace newest-created display or touch its older payload", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  const old = {
    ...collection,
    id: oldId,
    tripName: "Other completed request",
    createdAt: "2026-12-01T08:00:00Z",
  };
  const oldRow = row(owner.id, { id: oldId, created_at: old.createdAt, trip_name: old.tripName });
  await seed(page, [row(owner.id), oldRow]);
  await classify(page, owner.id, {
    kind: "ready",
    requestId: currentRequestId,
    recommendation: old,
  });
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(collectionRegion(page)).not.toContainText(old.tripName);
  const current = await state(page);
  expect(current.recommendations.find(({ id }: { id: string }) => id === oldId)).toEqual(oldRow);
  const request = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    `wayfarers:recommendation-request:v1:${owner.id}`,
  );
  expect(request).toMatchObject({ kind: "ready", currentRequestId, resolvedGenerationId: oldId });
});
