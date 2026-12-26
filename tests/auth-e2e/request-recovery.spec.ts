import { expect, test, type Page } from "@playwright/test";
import response from "../../docs/stage-2/recommendation-example.json" with { type: "json" };
import type { RecommendationResolution } from "../../src/modules/recommendations/resolution-contract";
import { createSavedOwner } from "../support/owners";
import { validProfile } from "../fixtures";
import { unavailableGeneration } from "../support/recommendations";
import { recommendationChangeKey } from "../../src/lib/recommendations/cross-tab";
import { latestDraft } from "../support/drafts";

// Full Chromium supports native window-focus changes; headless shell keeps every page focused.
test.use({ channel: "chromium" });

const SERVICE = "http://127.0.0.1:54329";
const prefix = "wayfarers:recommendation-request:v1:";
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const generation = "33333333-3333-4333-8333-333333333333";
const ready: RecommendationResolution = {
  kind: "ready",
  requestId: a,
  recommendation: {
    id: generation,
    createdAt: "2026-12-13T12:00:00Z",
    tripName: "Earlier saved trip",
    response,
  },
};
const status = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation status", exact: true });
async function fixture(page: Page) {
  return (await page.request.get(`${SERVICE}/__test/state`)).json();
}
async function resolution(page: Page, ownerId: string, value: RecommendationResolution) {
  await page.request.post(`${SERVICE}/__test/resolution`, { data: { ownerId, resolution: value } });
  if (value.kind === "ready")
    await page.request.post(`${SERVICE}/__test/recommendations`, {
      data: {
        recommendations: [
          {
            id: value.recommendation.id,
            user_id: ownerId,
            trip_name: value.recommendation.tripName,
            created_at: value.recommendation.createdAt,
            last_accessed_at: value.recommendation.createdAt,
            response: value.recommendation.response,
          },
        ],
      },
    });
}
async function stored(page: Page, ownerId: string) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), prefix + ownerId);
}
async function delayedCompletion(page: Page) {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  let held = false;
  await page.route("**/api/recommendations/latest/content", async (route) => {
    if (route.request().method() !== "GET" || held) return route.continue();
    held = true;
    const old = await route.fetch();
    arrived();
    await gate;
    await route.fulfill({ response: old });
  });
  return { captured, release };
}

test.describe("retrieval consistency", () => {
  test("a save during Form retrieval without a tab notification re-reads before displaying it", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    let profileReads = 0;
    let release!: () => void;
    let captured!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const oldRead = new Promise<void>((resolve) => {
      captured = resolve;
    });
    await page.route("**/api/trips", async (route) => {
      if (route.request().method() !== "GET" || ++profileReads !== 1) return route.continue();
      const old = await route.fetch();
      captured();
      await gate;
      await route.fulfill({ response: old });
    });
    const reads = countContentReads(page);
    try {
      await page.goto("/recommendations");
      await oldRead;
      // A server-side save models an update without #57's browser notification.
      await page.request.post("/api/trips", {
        data: { profile: { ...owner.answers, destinations: ["France"] } },
      });
      await resolution(page, owner.id, updated);
      release();
      await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
      await expect(collectionRegion(page)).toContainText("Updated saved trip");
      expect(profileReads).toBe(2);
      expect(reads()).toBe(2);
      expect(generationCalls()).toBe(0);
    } finally {
      release();
    }
  });

  test("a second change stops automatic re-reading and offers explicit retry", async ({ page }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    let reads = 0;
    const ids = [a, b, generation];
    await page.route("**/api/recommendations/latest/content", async (route) => {
      const old = await route.fetch();
      reads++;
      if (reads <= 2) await resolution(page, owner.id, { ...updated, requestId: ids[reads] });
      await route.fulfill({ response: old });
    });
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("couldn’t confirm the latest saved trip");
    expect(reads).toBe(2);
    expect(generationCalls()).toBe(0);
    await status(page)
      .getByRole("button", { name: "Retry checking recommendations", exact: true })
      .click();
    await expect(collectionRegion(page)).toContainText("Updated saved trip");
    await expect(status(page)).toContainText("Completed recommendations were found");
    expect(reads).toBe(3);
    expect(generationCalls()).toBe(0);
  });

  test("completion refresh re-reads a newer save instead of applying its earlier content", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    let posts = 0;
    let release!: () => void;
    let captured!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = new Promise<void>((resolve) => {
      captured = resolve;
    });
    await page.route("**/api/recommendations/generate", async (route) => {
      posts++;
      await resolution(page, owner.id, updated);
      await route.fulfill({ json: { ...updated, ownerId: owner.id } });
    });
    let reads = 0;
    await page.route("**/api/recommendations/latest/content", async (route) => {
      if (++reads !== 2) return route.continue();
      const old = await route.fetch();
      captured();
      await gate;
      await route.fulfill({ response: old });
    });
    try {
      await page.goto("/recommendations");
      await held;
      await page.request.post("/api/trips", {
        data: { profile: { ...owner.answers, destinations: ["France"] } },
      });
      await resolution(page, owner.id, {
        ...updated,
        requestId: generation,
        recommendation: { ...updated.recommendation, id: a, tripName: "Newest saved trip" },
      });
      release();
      await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
      await expect(collectionRegion(page)).toContainText("Newest saved trip");
      expect(reads).toBe(3);
      expect(posts).toBe(1);
      expect(await stored(page, owner.id)).toMatchObject({
        currentRequestId: generation,
        kind: "ready",
      });
    } finally {
      release();
    }
  });

  test("completion rechecking generates for a newly discovered saved request", async ({ page }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    const newest: RecommendationResolution = {
      ...updated,
      requestId: generation,
      recommendation: { ...updated.recommendation, id: a, tripName: "Newest saved trip" },
    };
    let posts = 0;
    await page.route("**/api/recommendations/generate", async (route) => {
      const completed = ++posts === 1 ? updated : newest;
      await resolution(page, owner.id, completed);
      await route.fulfill({ json: { ...completed, ownerId: owner.id } });
    });
    let reads = 0;
    await page.route("**/api/recommendations/latest/content", async (route) => {
      const previous = await route.fetch();
      if (++reads === 2) {
        // Save while the first generation's completion content is being retrieved.
        await page.request.post("/api/trips", {
          data: { profile: { ...owner.answers, destinations: ["France"] } },
        });
        await resolution(page, owner.id, { kind: "generation-required", requestId: generation });
      }
      await route.fulfill({ response: previous });
    });

    await page.goto("/recommendations");
    await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
    await expect(collectionRegion(page)).toContainText("Newest saved trip");
    expect(reads).toBe(4);
    expect(posts).toBe(2);
    expect(await stored(page, owner.id)).toMatchObject({
      currentRequestId: generation,
      kind: "ready",
    });
  });

  test("an invalidated completion refresh cannot restore old content after a newer read", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    let release!: () => void;
    let captured!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = new Promise<void>((resolve) => {
      captured = resolve;
    });
    await page.route("**/api/recommendations/generate", async (route) => {
      await resolution(page, owner.id, updated);
      await route.fulfill({ json: { ...updated, ownerId: owner.id } });
    });
    let reads = 0;
    await page.route("**/api/recommendations/latest/content", async (route) => {
      if (++reads !== 2) return route.continue();
      const old = await route.fetch();
      captured();
      await gate;
      await route.fulfill({ response: old });
    });
    try {
      await page.goto("/recommendations");
      await held;
      await resolution(page, owner.id, {
        ...updated,
        requestId: generation,
        recommendation: { ...updated.recommendation, id: a, tripName: "Newer accepted trip" },
      });
      await returnEvents(page);
      await expect(collectionRegion(page)).toContainText("Newer accepted trip");
      release();
      await expect(status(page)).toContainText("Completed recommendations were found");
      await expect(collectionRegion(page)).toContainText("Newer accepted trip");
      expect(reads).toBe(3);
    } finally {
      release();
    }
  });
});
let generationCalls: () => number;
test.beforeEach(async ({ page }) => {
  await page.request.post(`${SERVICE}/__test/reset`);
  generationCalls = await unavailableGeneration(page);
});
test.afterEach(async ({ page }) => {
  expect(generationCalls()).toBeLessThanOrEqual(1);
  expect(
    (await fixture(page)).rpcCalls.every(({ name }: { name: string }) =>
      [
        "insert_or_update_form",
        "load_my_form",
        "read_my_latest_recommendation",
        "resolve_my_recommendation",
      ].includes(name),
    ),
  ).toBe(true);
});

test("a delayed old completion cannot fulfill a newer save confirmed on the server", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await page.goto("/recommendations");
  await expect(status(page)).toContainText("Completed recommendations were found");
  const old = await delayedCompletion(page);
  try {
    await page.reload();
    await old.captured;
    const saved = await page.request.post("/api/trips", {
      data: { profile: { ...owner.answers, budget: "premium" } },
    });
    expect(saved.status()).toBe(200);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    old.release();
    await expect(status(page)).toContainText("couldn’t confirm generation");
    expect(await stored(page, owner.id)).toMatchObject({
      kind: "generation-required",
      currentRequestId: b,
      completedRequestId: a,
      resolvedGenerationId: generation,
    });
    await expect(status(page)).not.toContainText("Completed recommendations were found");
  } finally {
    old.release();
  }
});

test("retained older results and a cached clean record do not satisfy the current saved change", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, { kind: "generation-required", requestId: b });
  await page.request.post(`${SERVICE}/__test/recommendations`, {
    data: {
      recommendations: [
        {
          id: generation,
          user_id: owner.id,
          trip_name: "Earlier saved trip",
          created_at: "2026-12-13T12:00:00Z",
          last_accessed_at: "2026-12-13T12:00:00Z",
        },
      ],
    },
  });
  await page.addInitScript(
    ({ key, ownerId, a, generation }) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          ownerId,
          kind: "ready",
          currentRequestId: a,
          completedRequestId: a,
          resolvedGenerationId: generation,
        }),
      ),
    { key: prefix + owner.id, ownerId: owner.id, a, generation },
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(status(page)).toContainText("couldn’t confirm generation");
  expect(await stored(page, owner.id)).toMatchObject({
    currentRequestId: b,
    completedRequestId: a,
    kind: "generation-required",
  });
  await expect(
    page.getByRole("region", { name: "Saved recommendation collection", exact: true }),
  ).toContainText("Earlier saved trip");
  expect((await fixture(page)).attempts).toBe(1);
});

test("an owner change during a lookup rejects the old response and clears the old profile view", async ({
  page,
}) => {
  const first = await createSavedOwner(page);
  await resolution(page, first.id, ready);
  const old = await delayedCompletion(page);
  try {
    await page.goto("/recommendations");
    await old.captured;
    const second = await createSavedOwner(page, { ...validProfile(), destinations: ["France"] });
    await resolution(page, second.id, { kind: "generation-required", requestId: b });
    old.release();
    await expect(page.getByRole("status")).toContainText("identity changed");
    await expect(page.getByText("Your trip: Japan · Italy", { exact: true })).toHaveCount(0);
    await expect(
      page.getByText("Completed recommendations were found for your saved trip preferences."),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
    await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
    await expect(status(page)).toContainText("Recommendations are not ready yet");
    expect(await stored(page, second.id)).toMatchObject({
      ownerId: second.id,
      currentRequestId: b,
      completedRequestId: null,
      resolvedGenerationId: null,
    });
    expect((await fixture(page)).attempts).toBe(2);
  } finally {
    old.release();
  }
});

test("losing the session rejects the outstanding completion and preserves explicit recovery", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  const old = await delayedCompletion(page);
  try {
    await page.goto("/recommendations");
    await old.captured;
    await page.context().clearCookies();
    old.release();
    await expect(page.getByRole("status")).toContainText("browser session could not be verified");
    await expect(
      page.getByText("Completed recommendations were found for your saved trip preferences."),
    ).toHaveCount(0);
    await page
      .getByRole("main")
      .getByRole("link", { name: "Trip preferences", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "previous browser session" }),
    ).toBeVisible();
    expect((await fixture(page)).attempts).toBe(1);
  } finally {
    old.release();
  }
});

for (const mode of ["write", "read and write"] as const) {
  test(`${mode} storage failure preserves the successful save, memory state and resolution retry`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.addInitScript(
      ({ prefix, mode }) => {
        const get = Storage.prototype.getItem;
        const set = Storage.prototype.setItem;
        Storage.prototype.getItem = function (key) {
          if (mode === "read and write" && key.startsWith(prefix))
            throw new Error("blocked recommendation storage");
          return get.call(this, key);
        };
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith(prefix)) throw new Error("blocked recommendation storage");
          return set.call(this, key, value);
        };
      },
      { prefix, mode },
    );
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("Completed recommendations were found");
    await page.getByRole("link", { name: "Wayfarers trip preferences", exact: true }).click();
    await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
    await page.getByText("Premium", { exact: true }).click();
    await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    let fail = true;
    await page.route("**/api/recommendations/resolve", (route) =>
      fail && route.request().method() === "GET"
        ? route.fulfill({ status: 502, json: { code: "RECOMMENDATIONS_UNAVAILABLE" } })
        : route.continue(),
    );
    await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
    await expect(page).toHaveURL(/\/recommendations$/);
    await expect(status(page)).toContainText("couldn’t check your saved recommendations");
    await expect(page.getByText("Your trip has been saved as Spring holiday.")).toBeVisible();
    const afterSave = await fixture(page);
    expect(afterSave.forms[0].json.budget).toBe("premium");
    const saves = afterSave.rpcCalls.filter(
      ({ name }: { name: string }) => name === "insert_or_update_form",
    ).length;
    fail = false;
    await status(page)
      .getByRole("button", { name: "Retry checking recommendations", exact: true })
      .click();
    await expect(status(page)).toContainText("Recommendations are not ready yet");
    const afterRetry = await fixture(page);
    expect(
      afterRetry.rpcCalls.filter(({ name }: { name: string }) => name === "insert_or_update_form"),
    ).toHaveLength(saves);
    expect(afterRetry.attempts).toBe(1);
  });
}

for (const raw of ["malformed", "missing"] as const) {
  test(`${raw} browser state falls back to server resolution without inventing work or completion`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, { kind: "in-progress", requestId: b, workId: a });
    if (raw === "malformed")
      await page.addInitScript((key) => localStorage.setItem(key, "broken"), prefix + owner.id);
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("are in progress");
    expect(await stored(page, owner.id)).toMatchObject({
      kind: "in-progress",
      currentRequestId: b,
      completedRequestId: null,
    });
    expect((await fixture(page)).attempts).toBe(1);
  });
}

// Exercise a real tab return as well as deterministic overlapping-event cases.
async function returnFromAnotherTab(page: Page, change: () => Promise<void>) {
  const other = await page.context().newPage();
  const currentSession = await page.context().newCDPSession(page);
  const otherSession = await page.context().newCDPSession(other);
  try {
    // Playwright otherwise emulates focus/visibility even for background tabs.
    await currentSession.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    await otherSession.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    await other.goto("about:blank");
    await other.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await change();
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
  } finally {
    await other.close();
    await currentSession.detach();
  }
}
async function returnEvents(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
}
const collectionRegion = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation collection", exact: true });
const updated: Extract<RecommendationResolution, { kind: "ready" }> = {
  ...ready,
  requestId: b,
  recommendation: {
    ...ready.recommendation,
    id: "44444444-4444-4444-8444-444444444444",
    tripName: "Updated saved trip",
    createdAt: "2026-12-16T08:00:00Z",
  },
};

test("returning to an inactive tab refreshes backend data despite a cleared browser cache", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText("Earlier saved trip");
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/recommendations/latest/content") reads++;
  });
  await returnFromAnotherTab(page, async () => {
    await page.request.post("/api/trips", {
      data: { profile: { ...owner.answers, destinations: ["France"] } },
    });
    await resolution(page, owner.id, updated);
    await page.evaluate((key) => localStorage.removeItem(key), prefix + owner.id);
  });
  await expect(collectionRegion(page)).toContainText("Updated saved trip");
  await expect(page.getByText("Your trip: France", { exact: true })).toBeVisible();
  expect(reads).toBe(1);
  expect(generationCalls()).toBe(0);
  expect((await fixture(page)).attempts).toBe(1);
});

test("return events during a slow read queue one follow-up and cannot restore old content", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText("Earlier saved trip");
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/recommendations/latest/content") reads++;
  });
  const old = await delayedCompletion(page);
  try {
    await returnEvents(page);
    await old.captured;
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    await resolution(page, owner.id, updated);
    await returnEvents(page);
    await returnEvents(page);
    old.release();
    await expect(collectionRegion(page)).toContainText("Updated saved trip");
    expect(reads).toBe(2);
    expect(await stored(page, owner.id)).toMatchObject({ kind: "ready", currentRequestId: b });
    expect(generationCalls()).toBe(0);
  } finally {
    old.release();
  }
});

for (const resource of ["profile", "content"] as const) {
  test(`same-owner ${resource} failure on return preserves cards and offers read retry`, async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/recommendations");
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    let failed = true;
    await page.route(
      resource === "profile" ? "**/api/trips" : "**/api/recommendations/latest/content",
      (route) => (failed ? route.fulfill({ status: 502, json: {} }) : route.continue()),
    );
    await returnEvents(page);
    const retry = page.getByRole("button", {
      name: resource === "profile" ? "Retry loading profile" : "Retry loading recommendations",
      exact: true,
    });
    await expect(retry).toBeVisible();
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    await expect(page.locator("article").first()).toBeVisible();
    failed = false;
    await retry.click();
    await expect(retry).toHaveCount(0);
    expect(generationCalls()).toBe(0);
  });
}

test("Back/Forward rechecks a route without retrying quota-blocked generation", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await resolution(page, owner.id, { kind: "generation-required", requestId: b });
  let posts = 0;
  await page.route("**/api/recommendations/generate", (route) => {
    posts++;
    return route.fulfill({
      status: 429,
      json: {
        kind: "allowance-exhausted",
        ownerId: owner.id,
        requestId: b,
        resetAt: null,
      },
    });
  });
  await page.goto("/recommendations");
  await expect(status(page)).toContainText("allowance is currently insufficient");
  await page.getByRole("link", { name: "Wayfarers trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/edit=preferences/);
  await expect(page.getByRole("heading", { name: "Review your trip", exact: true })).toBeVisible();
  await page.goBack();
  await expect(collectionRegion(page)).toContainText("Earlier saved trip");
  await expect(status(page)).toContainText("allowance is currently insufficient");
  expect(posts).toBe(1);
  await page.goForward();
  await expect(page).toHaveURL(/edit=preferences/);
  expect(posts).toBe(1);
});

test("returning during a generation POST keeps observing that call without duplicating it", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await resolution(page, owner.id, { kind: "generation-required", requestId: b });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  await page.route("**/api/recommendations/generate", async (route) => {
    posts++;
    await gate;
    await route.fulfill({ json: { ...updated, ownerId: owner.id } });
  });
  try {
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("Creating recommendations");
    const checked = page.waitForResponse("**/api/recommendations/resolve");
    await returnFromAnotherTab(page, async () => {});
    await checked;
    await expect(status(page)).toContainText("Creating recommendations");
    await resolution(page, owner.id, updated);
    release();
    await expect(collectionRegion(page)).toContainText("Updated saved trip");
    expect(posts).toBe(1);
    expect((await fixture(page)).forms).toHaveLength(1);
  } finally {
    release();
  }
});

test("a newly verified saved request discovered on return can generate once", async ({ page }) => {
  const owner = await createSavedOwner(page);
  await resolution(page, owner.id, ready);
  await page.goto("/recommendations");
  await expect(collectionRegion(page)).toContainText("Earlier saved trip");
  const before = await fixture(page);
  let posts = 0;
  await page.route("**/api/recommendations/generate", async (route) => {
    posts++;
    await resolution(page, owner.id, updated);
    await route.fulfill({ json: { ...updated, ownerId: owner.id } });
  });
  await resolution(page, owner.id, { kind: "generation-required", requestId: b });
  await returnEvents(page);
  await expect(collectionRegion(page)).toContainText("Updated saved trip");
  expect(posts).toBe(1);
  expect((await fixture(page)).forms).toEqual(before.forms);
  await returnEvents(page);
  await expect(status(page)).toContainText("Completed recommendations were found");
  expect(posts).toBe(1);
});

// Writes in another real document exercise native storage delivery, not synthetic StorageEvents.
async function notifyFrom(page: Page, ownerId: string, sequences = [1], kind = "saved") {
  await page.evaluate(
    ({ key, ownerId, sequences, kind }) => {
      for (const sequence of sequences)
        localStorage.setItem(
          key,
          JSON.stringify({
            version: 1,
            senderId: "90000000-0000-4000-8000-000000000001",
            sequence,
            kind,
            ownerId,
          }),
        );
    },
    { key: recommendationChangeKey, ownerId, sequences, kind },
  );
}
function countContentReads(page: Page) {
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/recommendations/latest/content") reads++;
  });
  return () => reads;
}
async function otherTab(page: Page) {
  const other = await page.context().newPage();
  await unavailableGeneration(other);
  await other.goto("/?edit=preferences");
  await expect(other.getByRole("heading", { name: "Review your trip", exact: true })).toBeVisible();
  return other;
}

test.describe("cross-tab invalidation", () => {
  test("completed hints cannot retry quota-blocked work or clear its unresolved state", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    let posts = 0;
    await page.route("**/api/recommendations/generate", (route) => {
      posts++;
      return route.fulfill({
        status: 429,
        json: {
          kind: "allowance-exhausted",
          ownerId: owner.id,
          requestId: b,
          resetAt: null,
        },
      });
    });
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("allowance is currently insufficient");
    const sender = await otherTab(page);
    const reads = countContentReads(page);
    try {
      await notifyFrom(sender, owner.id, [1, 2, 2], "completed");
      await expect.poll(reads).toBe(1);
      await expect(status(page)).toContainText("allowance is currently insufficient");
      expect(await stored(page, owner.id)).toMatchObject({
        kind: "generation-required",
        currentRequestId: b,
      });
      expect(posts).toBe(1);
    } finally {
      await sender.close();
    }
  });

  test("remote changes do not overwrite unfinished preferences or redirect their editor", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/?edit=preferences");
    await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
    await page.getByText("Premium", { exact: true }).click();
    await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
    await expect.poll(async () => (await latestDraft(page))?.profile.budget).toBe("premium");
    const draft = await latestDraft(page);
    const sender = await page.context().newPage();
    try {
      await sender.goto("/recommendations");
      await expect(collectionRegion(sender)).toContainText("Earlier saved trip");
      const before = await fixture(page);
      await notifyFrom(sender, owner.id);
      // Let reconciliation run; only the editor's existing draft may remain in browser storage.
      await page.waitForTimeout(350);
      await expect(page).toHaveURL(/edit=preferences/);
      await expect(
        page.getByRole("heading", { name: "Review your trip", exact: true }),
      ).toBeVisible();
      expect(await latestDraft(page)).toEqual(draft);
      const after = await fixture(page);
      expect(after.forms).toEqual(before.forms);
      expect(after.attempts).toBe(before.attempts);
    } finally {
      await sender.close();
    }
  });

  test("a remote cache invalidation after session loss hides old content without creating an identity", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/recommendations");
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    const sender = await otherTab(page);
    try {
      await page.context().clearCookies();
      await notifyFrom(sender, owner.id);
      await expect(page.getByRole("status")).toContainText("browser session could not be verified");
      await expect(page.getByText("Earlier saved trip", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Your trip: Japan · Italy", { exact: true })).toHaveCount(0);
      expect((await fixture(page)).attempts).toBe(1);
      expect(generationCalls()).toBe(0);
    } finally {
      await sender.close();
    }
  });

  test("a confirmed UI save notifies the other tab without a return, reload or second save", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/recommendations");
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    const sender = await otherTab(page);
    const reads = countContentReads(page);
    try {
      await sender.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
      await sender.getByText("Premium", { exact: true }).click();
      await sender.getByRole("button", { name: "Save & return to review", exact: true }).click();
      await resolution(page, owner.id, { kind: "generation-required", requestId: b });
      const before = await fixture(page);
      await sender.getByRole("button", { name: "Save travel profile", exact: true }).click();
      await expect(sender).toHaveURL(/\/recommendations$/);
      await expect(status(page)).toContainText("couldn’t confirm generation");
      expect(await stored(page, owner.id)).toMatchObject({
        currentRequestId: b,
        kind: "generation-required",
      });
      expect(reads()).toBe(1);
      expect(generationCalls()).toBe(1);
      await expect(collectionRegion(page)).toContainText("Earlier saved trip");
      const after = await fixture(page);
      expect(after.forms[0].json.budget).toBe("premium");
      expect(after.attempts).toBe(before.attempts);
      expect(
        after.rpcCalls.filter(({ name }: { name: string }) => name === "insert_or_update_form"),
      ).toHaveLength(
        before.rpcCalls.filter(({ name }: { name: string }) => name === "insert_or_update_form")
          .length + 1,
      );
    } finally {
      await sender.close();
    }
  });

  test("a completed generation notifies a pending tab and refreshes its retained collection", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    const sender = await page.context().newPage();
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    let posts = 0;
    await sender.route("**/api/recommendations/generate", async (route) => {
      posts++;
      arrived();
      await gate;
      await route.fulfill({ json: { ...updated, ownerId: owner.id } });
    });
    try {
      await sender.goto("/recommendations");
      await started;
      await resolution(page, owner.id, { kind: "in-progress", requestId: b, workId: a });
      await page.goto("/recommendations");
      await expect(status(page)).toContainText("in progress");
      const reads = countContentReads(page);
      // Freeze the pending-observation interval so completion must arrive through the notification.
      await page.clock.install();
      await page.clock.pauseAt(new Date());
      await resolution(page, owner.id, updated);
      const notified = page.evaluate(
        (key) =>
          new Promise<void>((resolve) => {
            window.addEventListener("storage", function received(event) {
              if (event.key !== key) return;
              window.removeEventListener("storage", received);
              resolve();
            });
          }),
        recommendationChangeKey,
      );
      release();
      await notified;
      await page.clock.runFor(200);
      await expect(collectionRegion(page)).toContainText("Updated saved trip");
      expect(reads()).toBe(1);
      expect(posts).toBe(1);
      expect(generationCalls()).toBe(0);
    } finally {
      release();
      await sender.close();
    }
  });

  test("duplicate, reordered, malformed and foreign hints cannot forge completion or cause echoes", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    await page.goto("/recommendations");
    await expect(status(page)).toContainText("couldn’t confirm generation");
    const sender = await otherTab(page);
    const reads = countContentReads(page);
    try {
      await notifyFrom(sender, owner.id, [3, 3, 2, 4], "completed");
      await expect.poll(reads).toBe(1);
      await expect(status(page)).toContainText("couldn’t confirm generation");
      await notifyFrom(sender, "99999999-9999-4999-8999-999999999999", [5]);
      await sender.evaluate((key) => {
        localStorage.setItem(key, "broken");
        localStorage.setItem(key, JSON.stringify({ kind: "ready", ownerId: "forged" }));
        localStorage.setItem("wayfarers:travel-profile:irrelevant", "{}");
        localStorage.removeItem("wayfarers:travel-profile:irrelevant");
      }, recommendationChangeKey);
      // Wait past the known 150 ms grouping period to detect an unwanted echo/retry.
      await page.waitForTimeout(350);
      expect(reads()).toBe(1);
      expect(generationCalls()).toBe(1);
      expect(await stored(page, owner.id)).toMatchObject({
        kind: "generation-required",
        currentRequestId: b,
      });
      expect((await fixture(page)).attempts).toBe(1);
    } finally {
      await sender.close();
    }
  });

  for (const removal of ["remove", "clear"] as const) {
    test(`${removal} in another tab rechecks without creating work or an identity`, async ({
      page,
    }) => {
      const owner = await createSavedOwner(page);
      await resolution(page, owner.id, ready);
      await page.goto("/recommendations");
      await expect(collectionRegion(page)).toContainText("Earlier saved trip");
      const sender = await otherTab(page);
      const before = await fixture(page);
      const reads = countContentReads(page);
      try {
        await sender.evaluate(
          ({ key, removal }) => {
            if (removal === "clear") localStorage.clear();
            else localStorage.removeItem(key);
          },
          { key: prefix + owner.id, removal },
        );
        await expect.poll(reads).toBe(1);
        await expect(status(page)).toContainText("Completed recommendations were found");
        expect(generationCalls()).toBe(0);
        const after = await fixture(page);
        expect(after.attempts).toBe(before.attempts);
        expect(after.forms).toEqual(before.forms);
      } finally {
        await sender.close();
      }
    });
  }

  test("a hint during an old content read queues one fresh read and rejects the old result", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/recommendations");
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    const sender = await otherTab(page);
    const reads = countContentReads(page);
    const old = await delayedCompletion(page);
    try {
      await notifyFrom(sender, owner.id);
      await old.captured;
      await resolution(page, owner.id, updated);
      await notifyFrom(sender, owner.id, [2, 3]);
      old.release();
      await expect(collectionRegion(page)).toContainText("Updated saved trip");
      expect(reads()).toBe(2);
      expect(generationCalls()).toBe(0);
    } finally {
      old.release();
      await sender.close();
    }
  });

  test("a hint during an outstanding generation keeps the same POST and accepts its completion", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    const sender = await otherTab(page);
    await resolution(page, owner.id, { kind: "generation-required", requestId: b });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let posts = 0;
    await page.route("**/api/recommendations/generate", async (route) => {
      posts++;
      await gate;
      await route.fulfill({ json: { ...updated, ownerId: owner.id } });
    });
    try {
      await page.goto("/recommendations");
      await expect(status(page)).toContainText("Creating recommendations");
      const checked = page.waitForResponse("**/api/recommendations/resolve");
      await notifyFrom(sender, owner.id, [1, 2, 3]);
      await checked;
      await expect(status(page)).toContainText("Creating recommendations");
      await resolution(page, owner.id, updated);
      release();
      await expect(collectionRegion(page)).toContainText("Updated saved trip");
      expect(posts).toBe(1);
    } finally {
      release();
      await sender.close();
    }
  });

  test("blocked notification writes preserve saving; return reconciliation remains the fallback", async ({
    page,
  }) => {
    const owner = await createSavedOwner(page);
    await resolution(page, owner.id, ready);
    await page.goto("/recommendations");
    await expect(collectionRegion(page)).toContainText("Earlier saved trip");
    const sender = await otherTab(page);
    try {
      await sender.evaluate((key) => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new Error("blocked notification");
          return set.call(this, name, value);
        };
      }, recommendationChangeKey);
      await sender.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
      await sender.getByText("Premium", { exact: true }).click();
      await sender.getByRole("button", { name: "Save & return to review", exact: true }).click();
      await sender.getByRole("button", { name: "Save travel profile", exact: true }).click();
      await expect(sender.getByText("Your trip has been saved as Spring holiday.")).toBeVisible();
      await resolution(page, owner.id, updated);
      const reads = countContentReads(page);
      await returnEvents(page);
      await expect(collectionRegion(page)).toContainText("Updated saved trip");
      expect(reads()).toBe(1);
      expect((await fixture(page)).forms[0].json.budget).toBe("premium");
      expect((await fixture(page)).attempts).toBe(1);
    } finally {
      await sender.close();
    }
  });
});
