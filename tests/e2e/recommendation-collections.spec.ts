import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { userId } from "../fixtures";
import { collection, mockRecommendationReads } from "../support/recommendations";
import {
  occurrenceKey,
  savePlaceRequestSchema,
  type SavedPlace,
  type HistoryContent,
} from "../../src/modules/recommendations/library-contract";

type Fixture = {
  owner: string;
  history: HistoryContent[];
  records: Map<string, SavedPlace[]>;
  saves: number;
  deletes: number;
  touches: string[];
  failSave: boolean;
  failDelete: boolean;
  failRead: boolean;
};
let fixture: Fixture;
let forbidden: string[];
const food = collection.response.categories.food_and_drinks[0];
const olderId = "91000000-0000-4000-8000-000000000001";
function bookmarksTab(page: Page, count: number) {
  return page.getByRole("tab", { name: "Bookmarks " + count, exact: true });
}
async function confirm(page: Page, country?: string) {
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await expect(dialog).toBeVisible();
  if (country) await dialog.getByLabel("Country", { exact: true }).selectOption(country);
  await dialog.getByRole("button", { name: "Save bookmark", exact: true }).click();
  await expect(dialog).toBeHidden();
}
async function addFood(page: Page) {
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  await confirm(page);
}
async function returnToPage(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
}

test.beforeEach(async ({ page }) => {
  const older = structuredClone(collection);
  older.id = olderId;
  older.tripName = "Earlier trip";
  older.createdAt = "2026-12-10T08:00:00Z";
  older.response.categories.food_and_drinks[0].place_name = "Earlier food place";
  const state: Fixture = (fixture = {
    owner: userId,
    history: [
      { ...collection, destinations: ["France"] },
      { ...older, destinations: ["Japan", "Italy"] },
    ],
    records: new Map(),
    saves: 0,
    deletes: 0,
    touches: [],
    failSave: false,
    failDelete: false,
    failRead: false,
  });
  forbidden = [];
  await mockRecommendationReads(page);
  await page.route("**/api/recommendations/history*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (id) {
      const selected = state.history.find((row) => row.id === id) ?? null;
      if (selected) state.touches.push(id);
      return route.fulfill({ json: { ownerId: state.owner, recommendation: selected } });
    }
    return route.fulfill({
      json: {
        ownerId: state.owner,
        history: state.history.map(({ id, tripName, createdAt, destinations }) => ({
          id,
          tripName,
          createdAt,
          destinations,
        })),
      },
    });
  });
  await page.route("**/api/recommendations/bookmarks", async (route) => {
    const owner = state.owner;
    const rows = state.records.get(owner) ?? [];
    if (route.request().method() === "GET")
      return route.fulfill(
        state.failRead
          ? { status: 502, json: { code: "RECOMMENDATIONS_UNAVAILABLE" } }
          : { json: { ownerId: owner, bookmarks: rows } },
      );
    if (route.request().method() === "POST") {
      state.saves++;
      const input = savePlaceRequestSchema.parse(route.request().postDataJSON());
      if (state.failSave)
        return route.fulfill({ status: 502, json: { code: "RECOMMENDATIONS_UNAVAILABLE" } });
      const existing = rows.find(
        (saved) => saved.source && occurrenceKey(saved.source) === occurrenceKey(input.source),
      );
      if (!existing && !state.history.some(({ id }) => id === input.source.generationId))
        return route.fulfill({ status: 409, json: { code: "RECOMMENDATION_EVICTED" } });
      const saved: SavedPlace = existing ?? { id: randomUUID(), ...input };
      if (!existing) state.records.set(owner, [...rows, saved]);
      return route.fulfill({ json: { ownerId: owner, bookmark: saved } });
    }
    expect(route.request().method()).toBe("DELETE");
    state.deletes++;
    const { id } = route.request().postDataJSON();
    if (state.failDelete)
      return route.fulfill({ status: 502, json: { code: "RECOMMENDATIONS_UNAVAILABLE" } });
    state.records.set(
      owner,
      rows.filter((row) => row.id !== id),
    );
    return route.fulfill({
      json: { ownerId: owner, id, removed: rows.some((row) => row.id === id) },
    });
  });
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path.startsWith("/api/") &&
      path !== "/api/recommendations/bookmarks" &&
      request.method() !== "GET"
    )
      forbidden.push(path);
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/recommendations");
  await expect(bookmarksTab(page, 0)).toBeVisible();
});
test.afterEach(() => expect(forbidden).toEqual([]));

test("country confirmation uses the loaded snapshot and bookmarks survive reload", async ({
  page,
}) => {
  const heart = page.locator("#rail-food article").first().locator("[data-bookmark-control]");
  await heart.focus();
  await heart.press("Enter");
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await expect(dialog.getByLabel("Country", { exact: true })).toHaveValue("France");
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await confirm(page);
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(bookmarksTab(page, 1)).toBeVisible();
  expect(fixture.records.get(userId)?.[0].country).toBe("France");
  await page.reload();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await expect(
    page.locator("#rail-food article").first().locator("[data-bookmark-control]"),
  ).toHaveAttribute("aria-pressed", "true");
});

test("a lost library session hides old content and recovers only after an explicit read retry", async ({
  page,
}) => {
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
  let lost = true;
  await page.route("**/api/recommendations/history*", (route) =>
    lost ? route.fulfill({ status: 401, json: { code: "UNAUTHENTICATED" } }) : route.fallback(),
  );
  await page.getByRole("button", { name: "Refresh history", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("browser session could not be verified");
  await expect(page.locator("#rail-food")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "History", exact: true })).toHaveCount(0);
  lost = false;
  await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
  await expect(bookmarksTab(page, 0)).toBeVisible();
});

test("history lists real metadata and loads all categories without changing the current request", async ({
  page,
}) => {
  const unresolved = "92000000-0000-4000-8000-000000000001";
  await page.route("**/api/recommendations/resolve", (route) =>
    route.fulfill({
      json: {
        ownerId: userId,
        resolution: { kind: "in-progress", requestId: unresolved, workId: olderId },
      },
    }),
  );
  await page.reload();
  const history = page.getByRole("combobox", { name: "History", exact: true });
  await expect(history.locator("option")).toHaveCount(3);
  await expect(history.locator("option").nth(1)).toContainText("French discoveries");
  await expect(history.locator("option").nth(1)).toContainText("France");
  expect(fixture.touches).toEqual([]);
  await history.selectOption(olderId);
  await expect(page.locator("#rail-food")).toContainText("Earlier food place");
  await expect(page.locator("#recommendations-panel section")).toHaveCount(8);
  await expect(
    page.getByRole("region", { name: "Recommendation history", exact: true }),
  ).toContainText("tracked separately");
  const current = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    "wayfarers:recommendation-request:v1:" + userId,
  );
  expect(current.currentRequestId).toBe(unresolved);
  expect(current.completedRequestId).not.toBe(unresolved);
  expect(fixture.touches).toEqual([olderId]);
  fixture.history[1].tripName = "Renamed retained trip";
  await page.getByRole("button", { name: "Refresh history", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Saved recommendation collection", exact: true }),
  ).toContainText("Renamed retained trip");
  expect(fixture.touches).toEqual([olderId]);
  await page.getByRole("button", { name: "Back to latest", exact: true }).click();
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
});

test("multi-country history requires a country choice and saved copies survive source eviction", async ({
  page,
}) => {
  await page.getByRole("combobox", { name: "History", exact: true }).selectOption(olderId);
  await expect(page.locator("#rail-food")).toContainText("Earlier food place");
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await expect(dialog.getByLabel("Country", { exact: true })).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Save bookmark", exact: true })).toBeDisabled();
  await confirm(page, "Japan");
  fixture.history = fixture.history.filter(({ id }) => id !== olderId);
  await page.reload();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await bookmarksTab(page, 1).click();
  const saved = page.getByRole("list", { name: "Bookmarked places", exact: true });
  await expect(
    saved.getByRole("heading", { name: "Earlier food place", exact: true }),
  ).toBeVisible();
  await expect(saved.getByText("Food & Drink · Japan", { exact: true })).toBeVisible();
});

test("a failed save stays unbookmarked and explicit retry creates one saved UUID", async ({
  page,
}) => {
  fixture.failSave = true;
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await dialog.getByRole("button", { name: "Save bookmark", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("couldn’t confirm saving");
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(
    page.locator("#rail-food article").first().locator("[data-bookmark-control]"),
  ).toHaveAttribute("aria-pressed", "false");
  fixture.failSave = false;
  await dialog.getByRole("button", { name: "Retry saving bookmark", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  expect(fixture.records.get(userId)).toHaveLength(1);
  expect(fixture.saves).toBe(2);
});

test("pending saves do not claim success or issue repeated writes", async ({ page }) => {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  await page.route("**/api/recommendations/bookmarks", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    arrived();
    await gate;
    return route.fallback();
  });
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await dialog.getByRole("button", { name: "Save bookmark", exact: true }).click();
  await captured;
  await expect(dialog.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(
    page.locator("#rail-food article").first().locator("[data-bookmark-control]"),
  ).toHaveAttribute("aria-pressed", "false");
  release();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  expect(fixture.saves).toBe(1);
});

test("failed removal preserves the saved copy and retry removes only its UUID", async ({
  page,
}) => {
  await addFood(page);
  await bookmarksTab(page, 1).click();
  fixture.failDelete = true;
  await page
    .getByRole("list", { name: "Bookmarked places", exact: true })
    .locator("[data-bookmark-control]")
    .click();
  const notice = page.getByRole("region", { name: "Saved bookmarks", exact: true });
  await expect(notice).toContainText("couldn’t confirm removal");
  await expect(bookmarksTab(page, 1)).toBeVisible();
  fixture.failDelete = false;
  await notice.getByRole("button", { name: "Retry removing bookmark", exact: true }).click();
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Keep a little inspiration." })).toBeVisible();
  await page.reload();
  await expect(bookmarksTab(page, 0)).toBeVisible();
});

test("eviction between listing and selection refreshes available history", async ({ page }) => {
  fixture.history = fixture.history.filter(({ id }) => id !== olderId);
  await page.getByRole("combobox", { name: "History", exact: true }).selectOption(olderId);
  await expect(
    page.getByRole("region", { name: "Recommendation history", exact: true }),
  ).toContainText("no longer retained");
  await expect(
    page.getByRole("combobox", { name: "History", exact: true }).locator("option"),
  ).toHaveCount(2);
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
});

test("an evicted source during confirmation offers another collection without claiming a save", async ({
  page,
}) => {
  await page.getByRole("combobox", { name: "History", exact: true }).selectOption(olderId);
  await expect(page.locator("#rail-food")).toContainText("Earlier food place");
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  const dialog = page.getByRole("dialog", { name: /^Save / });
  await dialog.getByLabel("Country", { exact: true }).selectOption("Japan");
  fixture.history = fixture.history.filter(({ id }) => id !== olderId);
  await dialog.getByRole("button", { name: "Save bookmark", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("no longer retained");
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Retry saving bookmark", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Choose another collection", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("legacy bookmarks stay unclassified and readable without retained recommendations", async ({
  page,
}) => {
  fixture.records.set(userId, [{ id: randomUUID(), country: "France", place: food, source: null }]);
  fixture.history = [];
  await page.route("**/api/trips", (route) => route.fulfill({ json: { profile: null } }));
  await page.route("**/api/recommendations/resolve", (route) =>
    route.fulfill({ json: { ownerId: userId, resolution: { kind: "missing-profile" } } }),
  );
  await page.route("**/api/recommendations/latest/content", (route) =>
    route.fulfill({ json: { recommendation: null } }),
  );
  await page.reload();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await bookmarksTab(page, 1).click();
  await expect(page.getByText("Unclassified · France", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: food.place_name, exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Recommendation history", exact: true }),
  ).toContainText("No retained");
});

test("bookmark read failure is recoverable and does not masquerade as an empty collection", async ({
  page,
}) => {
  fixture.failRead = true;
  await page.reload();
  const notice = page.getByRole("region", { name: "Saved bookmarks", exact: true });
  await expect(notice).toContainText("couldn’t load your bookmarks");
  await expect(page.getByRole("tab", { name: "Bookmarks …", exact: true })).toBeVisible();
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
  fixture.failRead = false;
  await notice.getByRole("button", { name: "Retry loading bookmarks", exact: true }).click();
  await expect(bookmarksTab(page, 0)).toBeVisible();
});

test("late selection responses cannot overwrite a newer selected collection", async ({ page }) => {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const old = fixture.history[1];
  await page.route("**/api/recommendations/history?id=" + olderId, async (route) => {
    arrived();
    await gate;
    await route.fulfill({ json: { ownerId: userId, recommendation: old } }).catch(() => {});
  });
  const history = page.getByRole("combobox", { name: "History", exact: true });
  await history.selectOption(olderId);
  await captured;
  await history.selectOption(collection.id);
  await expect(page.locator("#rail-food")).toContainText(food.place_name);
  release();
  await expect(page.locator("#rail-food")).not.toContainText("Earlier food place");
});

test("a changed owner rejects a late successful save response", async ({ page }) => {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  await page.route("**/api/recommendations/bookmarks", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const input = savePlaceRequestSchema.parse(route.request().postDataJSON());
    arrived();
    await gate;
    await route
      .fulfill({ json: { ownerId: userId, bookmark: { id: randomUUID(), ...input } } })
      .catch(() => {});
  });
  await page.locator("#rail-food article").first().locator("[data-bookmark-control]").click();
  await page
    .getByRole("dialog", { name: /^Save / })
    .getByRole("button", { name: "Save bookmark", exact: true })
    .click();
  await captured;
  fixture.owner = "93000000-0000-4000-8000-000000000001";
  fixture.history = [];
  await page.route("**/api/trips", (route) => route.fulfill({ json: { profile: null } }));
  await page.route("**/api/recommendations/resolve", (route) =>
    route.fulfill({ json: { ownerId: fixture.owner, resolution: { kind: "missing-profile" } } }),
  );
  await page.route("**/api/recommendations/latest/content", (route) =>
    route.fulfill({ json: { recommendation: null } }),
  );
  await returnToPage(page);
  await expect(bookmarksTab(page, 0)).toBeVisible();
  release();
  await expect(page.locator("#bookmarks-panel article")).toHaveCount(0);
  await expect(page.locator("#recommendations-panel article")).toHaveCount(0);
});

test("bookmarks support keyboard tabs, confirmed removal focus and responsive layouts", async ({
  page,
}, testInfo) => {
  await addFood(page);
  await page.locator("#rail-food article").nth(1).locator("[data-bookmark-control]").click();
  await confirm(page);
  const recommendations = page.getByRole("tab", { name: "Recommendations", exact: true });
  await recommendations.focus();
  await recommendations.press("End");
  await expect(bookmarksTab(page, 2)).toBeFocused();
  const saved = page.getByRole("list", { name: "Bookmarked places", exact: true });
  await expect(
    saved.locator("article").first().getByText(food.description, { exact: true }),
  ).toBeVisible();
  await expect(
    saved.locator("article").first().getByText("Why you may enjoy it", { exact: true }),
  ).toHaveCount(1);
  await saved.locator("[data-bookmark-control]").first().click();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await expect(saved.locator("[data-bookmark-control]")).toBeFocused();
  await saved.locator("[data-bookmark-control]").click();
  await expect(
    page.getByRole("button", { name: "Back to recommendations", exact: true }),
  ).toBeFocused();
  await bookmarksTab(page, 0).press("Home");
  await expect(recommendations).toBeFocused();
  if (testInfo.project.name === "desktop") {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const view of ["recommendations", "bookmarks"] as const) {
        await page
          .getByRole("tab", {
            name: view === "bookmarks" ? "Bookmarks 0" : "Recommendations",
            exact: true,
          })
          .click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
    }
  }
});
