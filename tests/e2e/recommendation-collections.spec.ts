import { expect, test, type Page } from "@playwright/test";
import { confirmedProfile } from "../fixtures";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/trips", (route) => route.fulfill({ json: { profile: null } }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/recommendations");
  await expect(page.getByRole("tab", { name: "Recommendations", exact: true })).toBeVisible();
});

function bookmarksTab(page: Page, count: number) {
  return page.getByRole("tab", { name: `Bookmarks ${count}`, exact: true });
}

test("heart toggles immediately and the bookmarks empty state returns to recommendations", async ({
  page,
}) => {
  const heart = page.locator("#rail-food > li").first().getByRole("button");
  await expect(heart).toHaveAccessibleName("Bookmark Kuromon Ichiba Market");
  await expect(heart).toHaveAttribute("title", "Bookmark Kuromon Ichiba Market");
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await heart.focus();
  await heart.press("Enter");
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(heart.locator("svg")).toHaveCSS("fill", "rgb(41, 76, 60)");
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await heart.press("Space");
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await bookmarksTab(page, 0).click();
  await expect(page.getByRole("heading", { name: "Keep a little inspiration." })).toBeVisible();
  await page.getByRole("button", { name: "Explore recommendations", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Recommendations", exact: true })).toBeFocused();
  await expect(page.locator("#rail-food")).toBeVisible();
});

test("categories and bookmark removal share one state without duplicate cards or new requests", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  await page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }).click();
  const categories = page.getByRole("navigation", { name: "Recommendation categories" });
  await categories.locator('[data-category="shopping"]').click();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await categories.locator('[data-category="food"]').click();
  await expect(
    page.getByRole("button", { name: "Remove Kuromon Ichiba Market from bookmarks", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await bookmarksTab(page, 1).click();
  const saved = page.getByRole("list", { name: "Bookmarked places", exact: true });
  await expect(saved.locator(":scope > li")).toHaveCount(1);
  await expect(
    saved.getByRole("heading", { name: "Kuromon Ichiba Market", exact: true }),
  ).toBeVisible();
  await expect(saved.getByText("Food & Drink", { exact: true })).toBeVisible();
  await saved
    .getByRole("button", { name: "Remove Kuromon Ichiba Market from bookmarks", exact: true })
    .click();
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back to recommendations", exact: true }),
  ).toBeFocused();
  await categories.locator('[data-category="food"]').click();
  await expect(
    page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("tab", { name: "Recommendations", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(apiRequests).toEqual([]);
});

test("history changes actual cards and exposes the selected trip, time and destination", async ({
  page,
}) => {
  const history = page.getByRole("combobox", { name: "History", exact: true });
  await expect(history.locator("option")).toHaveCount(3);
  await expect(history).toHaveValue("sample-latest");
  await expect(page.locator("#rail-food > li")).toHaveCount(5);
  await history.selectOption("sample-singapore-weekend");
  await expect(history).toHaveValue("sample-singapore-weekend");
  await expect(page.getByRole("heading", { name: "Singapore Weekend", exact: true })).toBeVisible();
  await expect(page.locator("#recommendations-panel time")).toContainText("5 Dec 2026");
  await expect(page.locator("#recommendations-panel time")).toContainText("SGT");
  await expect(
    page.locator("#recommendations-panel").getByText("Singapore", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Maxwell Food Centre", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Kuromon Ichiba Market", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("#rail-food > li")).toHaveCount(1);
  await page.getByRole("button", { name: "Back to latest", exact: true }).click();
  await expect(history).toHaveValue("sample-latest");
  await expect(page.getByRole("heading", { name: "Japan Inspiration", exact: true })).toBeVisible();
  await expect(page.locator("#rail-food > li")).toHaveCount(5);
  await expect(
    page.getByRole("heading", { name: "Kuromon Ichiba Market", exact: true }),
  ).toBeVisible();
});

test("bookmarks retain original descriptions, reasons and categories across history selections", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }).click();
  const history = page.getByRole("combobox", { name: "History", exact: true });
  await history.selectOption("sample-singapore-weekend");
  const originalCard = page.locator("#rail-food article").first();
  const description = await originalCard.locator("h3 ~ p").textContent();
  const reason = await originalCard
    .getByText(/Vegetarian|vegetarian/)
    .last()
    .textContent();
  await originalCard
    .getByRole("button", { name: "Bookmark Maxwell Food Centre", exact: true })
    .click();
  await history.selectOption("sample-kyoto-relaxed");
  await bookmarksTab(page, 2).click();
  const saved = page.getByRole("list", { name: "Bookmarked places", exact: true });
  await expect(saved.locator(":scope > li")).toHaveCount(2);
  const maxwell = saved
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Maxwell Food Centre", exact: true }) });
  await expect(maxwell.getByText(description!, { exact: true })).toBeVisible();
  await expect(maxwell.getByText(reason!, { exact: true })).toBeVisible();
  await expect(maxwell.getByText("Food & Drink", { exact: true })).toBeVisible();
  await maxwell.getByRole("button").click();
  await expect(bookmarksTab(page, 1)).toBeVisible();
  await history.selectOption("sample-singapore-weekend");
  await expect(page.getByRole("tab", { name: "Recommendations", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("button", { name: "Bookmark Maxwell Food Centre", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to latest", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Remove Kuromon Ichiba Market from bookmarks", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("historical empty categories stay empty and tabs support keyboard navigation", async ({
  page,
}) => {
  await page
    .getByRole("combobox", { name: "History", exact: true })
    .selectOption("sample-kyoto-relaxed");
  await page
    .getByRole("navigation", { name: "Recommendation categories" })
    .locator('[data-category="adventure"]')
    .click();
  await expect(page.locator("#discover-adventure")).toContainText(
    "There are no places in this category yet.",
  );
  await expect(page.locator("#rail-adventure > li")).toHaveCount(0);
  const recommendations = page.getByRole("tab", { name: "Recommendations", exact: true });
  await recommendations.focus();
  await recommendations.press("ArrowRight");
  await expect(bookmarksTab(page, 0)).toBeFocused();
  await expect(bookmarksTab(page, 0)).toHaveAttribute("aria-selected", "true");
  await bookmarksTab(page, 0).press("Home");
  await expect(recommendations).toBeFocused();
  await expect(recommendations).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#discover-adventure")).toContainText(
    "There are no places in this category yet.",
  );
});

test("collection state works with blocked storage and resets on reload", async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ["localStorage", "sessionStorage"])
      Object.defineProperty(window, key, {
        get() {
          throw new Error("Storage unavailable");
        },
      });
  });
  await page.reload();
  await page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }).click();
  await page
    .getByRole("combobox", { name: "History", exact: true })
    .selectOption("sample-kyoto-relaxed");
  await bookmarksTab(page, 1).click();
  await expect(
    page
      .getByRole("list", { name: "Bookmarked places", exact: true })
      .getByRole("heading", { name: "Kuromon Ichiba Market", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(bookmarksTab(page, 0)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "History", exact: true })).toHaveValue(
    "sample-latest",
  );
});

test("profile retrieval retries preserve the page's bookmarks and history selection", async ({
  page,
}) => {
  let recovering = false;
  await page.route("**/api/trips", (route) =>
    route.fulfill(
      recovering
        ? { json: { profile: confirmedProfile() } }
        : { status: 503, json: { code: "AUTH_UNAVAILABLE" } },
    ),
  );
  await page.reload();
  await page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }).click();
  await page
    .getByRole("combobox", { name: "History", exact: true })
    .selectOption("sample-singapore-weekend");
  await bookmarksTab(page, 1).click();
  recovering = true;
  await page.getByRole("button", { name: "Retry loading profile", exact: true }).click();
  await expect(bookmarksTab(page, 1)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "History", exact: true })).toHaveValue(
    "sample-singapore-weekend",
  );
  await expect(
    page
      .getByRole("list", { name: "Bookmarked places", exact: true })
      .getByRole("heading", { name: "Kuromon Ichiba Market", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry loading profile", exact: true }),
  ).toHaveCount(0);
});

test("collections fit narrow, tablet and desktop layouts", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Explicit viewport sweep runs once.");
  await page.getByRole("button", { name: "Bookmark Kuromon Ichiba Market", exact: true }).click();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const view of ["recommendations", "bookmarks"] as const) {
      await page
        .getByRole("tab", {
          name: view === "bookmarks" ? "Bookmarks 1" : "Recommendations",
          exact: true,
        })
        .click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await expect(page.getByRole("combobox", { name: "History", exact: true })).toBeVisible();
      if (width === 390 || width === 1440)
        await page.screenshot({
          path: `test-results/collections-${view}-${width}.png`,
          fullPage: true,
        });
    }
  }
});
