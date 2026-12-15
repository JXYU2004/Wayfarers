import { expect, test } from "@playwright/test";
import {
  confirmedProfile,
  profileId,
  sessionId,
  unfinishedDraft,
  validProfile,
  userId,
} from "../fixtures";
import { DRAFT_PREFIX, storedDrafts } from "../support/drafts";
import { mockRecommendationReads, collection, currentRequestId } from "../support/recommendations";

const DRAFT_KEY = "wayfarers:travel-profile:v1";
const profileNotice = (page: import("@playwright/test").Page) =>
  page.getByRole("region", { name: "Saved trip preferences", exact: true });
const collectionRegion = (page: import("@playwright/test").Page) =>
  page.getByRole("region", { name: "Saved recommendation collection", exact: true });
let generationAllowed = false;
test.beforeEach(async ({ page }) => {
  generationAllowed = false;
  await mockRecommendationReads(page);
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/recommendations/generate") {
      expect(generationAllowed).toBe(true);
      expect(request.method()).toBe("POST");
      expect(request.postData()).toBeNull();
    }
  });
});

test("automatic quota guidance preserves saved cards and fits the viewport", async ({
  page,
}, testInfo) => {
  generationAllowed = true;
  let posts = 0;
  await page.route("**/api/recommendations/resolve", (route) =>
    route.fulfill({
      json: {
        ownerId: userId,
        resolution: { kind: "generation-required", requestId: currentRequestId },
      },
    }),
  );
  await page.route("**/api/recommendations/generate", (route) => {
    posts++;
    return route.fulfill({
      status: 429,
      json: {
        kind: "allowance-exhausted",
        ownerId: userId,
        requestId: currentRequestId,
        resetAt: "2026-12-22T08:00:00Z",
      },
    });
  });
  await page.goto("/recommendations");
  const notice = page.getByRole("region", { name: "Saved recommendation status", exact: true });
  await expect(notice).toContainText("Next allowance reset:");
  await expect(notice).toContainText("does not include your latest saved changes");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.locator("#rail-food")).toContainText(
    collection.response.categories.food_and_drinks[0].personalised_reason,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-generation-quota.png`,
    fullPage: true,
  });
  await notice.getByRole("button", { name: "Check recommendation status", exact: true }).click();
  await expect(
    notice.getByRole("button", { name: "Retry generating recommendations", exact: true }),
  ).toBeVisible();
  expect(posts).toBe(1);
});

test("homepage navigation opens saved results and direct refresh preserves the collection", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Explore places", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  const response = await page.reload();
  expect(response?.status()).toBe(200);
  await expect(page.locator("main section")).toHaveCount(8);
  await expect(page.locator("main button[aria-expanded=true]")).toHaveCount(3);
  await page.getByRole("link", { name: "Wayfarers trip preferences" }).click();
  await expect(page.getByRole("heading", { name: "Trip details", exact: true })).toBeVisible();
});

const defaultOrder = [
  "food",
  "nature",
  "culture",
  "sightseeing",
  "adventure",
  "shopping",
  "relaxation",
  "hiddenGems",
];
test("saved collection shows reasons, starts with three open favourites and fits the viewport", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/recommendations");
  await expect(page.getByRole("heading", { name: "Discover your next adventure." })).toBeVisible();
  await expect(page.locator("main section")).toHaveCount(8);
  expect(
    await page
      .locator("main section")
      .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-category"))),
  ).toEqual(defaultOrder);
  await expect(page.locator("main button[aria-expanded=true]")).toHaveCount(3);
  await expect(page.locator("main button[aria-expanded=false]")).toHaveCount(5);
  await expect(page.getByText("8 categories · 40 places")).toBeVisible();
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.getByText(/Japan sample collection|These example places/)).toHaveCount(0);
  await expect(page.locator("#rail-food > li")).toHaveCount(5);
  await expect(page.locator("#rail-food")).toContainText(
    collection.response.categories.food_and_drinks[0].personalised_reason,
  );
  const image = page.locator("#rail-food img").first();
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
    )
    .toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: "test-results/" + testInfo.project.name + "-recommendations.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

for (const conflictingDraft of [false, true]) {
  test(
    "saved preferences survive refresh with " +
      (conflictingDraft ? "conflicting" : "no") +
      " drafts",
    async ({ page }) => {
      const saved = confirmedProfile({
        ...validProfile(),
        destinations: ["Italy"],
        topInterests: ["photography", "hiddenGems", "food"],
      });
      const draft = unfinishedDraft();
      const raw = JSON.stringify({
        version: 1,
        profileId,
        sessionId,
        step: 1,
        profile: validProfile(),
      });
      if (conflictingDraft)
        await page.addInitScript(
          ({ raw, draft, key, prefix }) => {
            localStorage.setItem(key, raw);
            localStorage.setItem(prefix + draft.revision, JSON.stringify(draft));
          },
          { raw, draft, key: DRAFT_KEY, prefix: DRAFT_PREFIX },
        );
      await page.route("**/api/trips", (route) => {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({ json: { profile: saved } });
      });
      await page.goto("/recommendations");
      for (const refresh of [false, true]) {
        if (refresh) await page.reload();
        await expect(page.getByText("Your trip: Italy", { exact: true })).toBeVisible();
        expect(
          await page
            .locator("main section")
            .evaluateAll((sections) =>
              sections.slice(0, 3).map((section) => section.getAttribute("data-category")),
            ),
        ).toEqual(["sightseeing", "hiddenGems", "food"]);
        await expect(page.locator("main button[aria-expanded=true]")).toHaveCount(3);
        await expect(page.locator("#toggle-sightseeing")).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator("#toggle-nature")).toHaveAttribute("aria-expanded", "false");
        await expect(page.getByText(/Your saved starred interests set the order/)).toBeVisible();
        await expect(collectionRegion(page)).toContainText(collection.tripName);
        expect(await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY)).toBe(
          conflictingDraft ? raw : null,
        );
        expect(await storedDrafts(page)).toEqual(conflictingDraft ? [draft] : []);
      }
    },
  );
}

test("successful Stage 1 save clears its draft and supplies dashboard preferences", async ({
  page,
}) => {
  const answers = { ...validProfile(), destinations: ["Italy"] };
  const draft = unfinishedDraft(answers);
  await page.addInitScript(
    ({ prefix, draft }) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(prefix + draft.revision, JSON.stringify(draft));
        sessionStorage.setItem("seeded", "true");
      }
    },
    { prefix: DRAFT_PREFIX, draft },
  );
  let saved: ReturnType<typeof confirmedProfile> | null = null;
  await page.route("**/api/trips", (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({ profile: answers });
      saved = confirmedProfile(answers);
    } else expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { profile: saved } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(page.getByText("Your trip: Italy", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your saved starred interests set the order/)).toBeVisible();
  expect(await storedDrafts(page)).toEqual([]);
});

test("waits for saved preferences without flashing sample categories", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/trips", async (route) => {
    await gate;
    await route.fulfill({ json: { profile: confirmedProfile() } });
  });
  await page.goto("/recommendations");
  try {
    await expect(page.getByRole("status")).toHaveText("Opening your discoveries…");
    await expect(page.locator("main")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("main section")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText(/Your saved starred interests set the order/)).toBeVisible();
});

test("a stalled profile read times out without losing saved results and permits profile-only retry", async ({
  page,
}) => {
  test.setTimeout(40_000);
  let recovering = false;
  await page.route("**/api/trips", (route) => {
    if (recovering) return route.fulfill({ json: { profile: confirmedProfile() } });
  });
  await page.goto("/recommendations");
  await expect(page.getByRole("status")).toHaveText("Opening your discoveries…");
  await expect(profileNotice(page).getByRole("status")).toHaveText(
    "Loading your saved profile took too long. Please try again.",
    { timeout: 25_000 },
  );
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.locator("main section")).toHaveCount(8);
  recovering = true;
  await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  await expect(page.getByText(/Your saved starred interests set the order/)).toBeVisible();
});

for (const failure of [
  {
    name: "missing session",
    status: 401,
    body: { code: "AUTH_REQUIRED" },
    message: "Your browser session could not be verified",
  },
  {
    name: "unconfigured database",
    status: 503,
    body: { code: "DATABASE_NOT_CONFIGURED" },
    message: "the database is not configured",
  },
  {
    name: "unavailable authentication",
    status: 503,
    body: { code: "AUTH_UNAVAILABLE" },
    message: "We couldn’t verify your browser session",
  },
  {
    name: "storage failure",
    status: 502,
    body: {},
    message: "We couldn’t load your saved profile",
  },
  { name: "network failure", status: 0, body: {}, message: "We couldn’t load your saved profile" },
  {
    name: "invalid JSON",
    status: 200,
    body: null,
    message: "We couldn’t confirm your saved profile",
  },
  {
    name: "invalid saved profile",
    status: 200,
    body: {
      profile: {
        ...confirmedProfile(),
        answers: { ...validProfile(), topInterests: ["food", "food", "unknown"] },
      },
    },
    message: "We couldn’t confirm your saved profile",
  },
  {
    name: "missing response field",
    status: 200,
    body: {},
    message: "We couldn’t confirm your saved profile",
  },
]) {
  test(
    "explains " + failure.name + " and retries saved-profile retrieval",
    async ({ page }, testInfo) => {
      let recovering = false;
      await page.route("**/api/trips", (route) => {
        expect(route.request().method()).toBe("GET");
        if (recovering) return route.fulfill({ json: { profile: confirmedProfile() } });
        if (!failure.status) return route.abort();
        return route.fulfill({
          status: failure.status,
          contentType: "application/json",
          body: failure.body === null ? "not json" : JSON.stringify(failure.body),
        });
      });
      await page.goto("/recommendations");
      await expect(profileNotice(page).getByRole("status")).toContainText(failure.message);
      if (failure.status === 401) {
        await expect(page.locator("article")).toHaveCount(0);
      } else {
        await expect(collectionRegion(page)).toContainText(collection.tripName);
        await expect(page.locator("main section")).toHaveCount(8);
      }
      await expect(
        profileNotice(page).getByRole("link", { name: "Trip preferences", exact: true }),
      ).toHaveAttribute("href", "/?edit=preferences");
      if (failure.name === "unconfigured database") {
        await page.screenshot({
          path: "test-results/" + testInfo.project.name + "-profile-unavailable.png",
          fullPage: true,
        });
        await page.setViewportSize({ width: 320, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
      recovering = true;
      await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
      await expect(page.getByText(/Your saved starred interests set the order/)).toBeVisible();
      await expect(page.locator("main section").first()).toHaveAttribute("data-category", "nature");
      await expect(page.locator("#toggle-nature")).toHaveAttribute("aria-expanded", "true");
      await expect(
        page.getByRole("button", { name: "Retry loading profile", exact: true }),
      ).toHaveCount(0);
    },
  );
}

test("never uses an unsaved draft when no saved profile exists, while retaining saved results", async ({
  page,
}) => {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: DRAFT_KEY,
    value: JSON.stringify({ version: 1, profileId, sessionId, step: 1, profile: validProfile() }),
  });
  await page.route("**/api/trips", (route) => route.fulfill({ json: { profile: null } }));
  await page.route("**/api/recommendations/resolve", (route) =>
    route.fulfill({ json: { ownerId: userId, resolution: { kind: "missing-profile" } } }),
  );
  await page.goto("/recommendations");
  await expect(profileNotice(page)).toContainText("No saved trip profile was found");
  await expect(page.getByText("Your trip: Japan · Italy", { exact: true })).toHaveCount(0);
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(page.locator("main section").first()).toHaveAttribute("data-category", "nature");
});

test("sections toggle independently and category navigation expands and tracks scrolling", async ({
  page,
}) => {
  await page.goto("/recommendations");
  await page.locator("#toggle-food").click();
  await expect(page.locator("#places-food")).toBeHidden();
  await expect(page.locator("#places-nature")).toBeVisible();
  await page.locator("#toggle-food").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#places-food")).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Recommendation categories" });
  await nav.locator('[data-category="shopping"]').click();
  await expect(page.locator("#toggle-shopping")).toHaveAttribute("aria-expanded", "true");
  await expect(nav.locator('[data-category="shopping"]')).toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(page.locator("#toggle-shopping")).toBeFocused();
  await expect
    .poll(() =>
      page.locator("#discover-shopping").evaluate((section) => {
        const top = section.getBoundingClientRect().top;
        return top >= 0 && top < innerHeight;
      }),
    )
    .toBe(true);
  // Finish the deliberate navigation, then exercise actual document scrolling.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Math.abs(window.scrollY - (document.documentElement.scrollHeight - innerHeight)) < 4 ||
          Math.abs(
            document.querySelector("#discover-shopping")!.getBoundingClientRect().top -
              (innerWidth <= 900 ? 151 : 24),
          ) < 4,
      ),
    )
    .toBe(true);
  await page.waitForTimeout(1300);
  await page
    .locator("#discover-nature")
    .evaluate((section) => section.scrollIntoView({ behavior: "instant", block: "start" }));
  await expect(nav.locator('[data-category="nature"]')).toHaveAttribute("aria-current", "location");
  expect(
    await page.locator("aside").evaluate((element) => element.getBoundingClientRect().top),
  ).toBe(0);
});

test("arrows and keyboard scroll one row independently with correct boundary states", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/recommendations");
  const food = page.locator("#rail-food");
  const nature = page.locator("#rail-nature");
  const previous = page.getByRole("button", {
    name: "Previous Food & Drink recommendations",
    exact: true,
  });
  const next = page.getByRole("button", { name: "Next Food & Drink recommendations", exact: true });
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect.poll(() => food.evaluate((rail) => rail.scrollLeft)).toBeGreaterThan(0);
  await expect(previous).toBeEnabled();
  expect(await nature.evaluate((rail) => rail.scrollLeft)).toBe(0);
  await previous.click();
  await expect(previous).toBeDisabled();
  await food.focus();
  await food.press("ArrowRight");
  await expect.poll(() => food.evaluate((rail) => rail.scrollLeft)).toBeGreaterThan(0);
  for (let step = 0; step < 5; step++) {
    const atEnd = await food.evaluate(
      (rail) => rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2,
    );
    if (atEnd) break;
    await next.click();
  }
  await expect(next).toBeDisabled();
  expect(await nature.evaluate((rail) => rail.scrollLeft)).toBe(0);
  await previous.click();
  await expect(next).toBeEnabled();
});

test("handles blocked browser storage and failed images gracefully", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("Storage unavailable");
      },
    }),
  );
  await page.route("**/images/recommendations/food.svg", (route) => route.abort());
  await page.goto("/recommendations");
  await expect(page.locator("#toggle-food")).toHaveAttribute("aria-expanded", "true");
  await expect(collectionRegion(page)).toContainText(collection.tripName);
  await expect(
    page.locator("#rail-food").getByRole("img", { name: "Place image unavailable" }).first(),
  ).toBeVisible();
  await page.locator("#toggle-food").click();
  await expect(page.locator("#places-food")).toBeHidden();
});

test("has no page overflow at narrow, tablet and desktop widths", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Explicit viewport sweep runs once.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/recommendations");
  await expect(page.locator("#toggle-food")).toBeVisible();
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByRole("navigation", { name: "Recommendation categories" })).toBeVisible();
  }
});
