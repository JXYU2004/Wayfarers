import { expect, test } from "@playwright/test";
import { profileId, sessionId, validProfile } from "../fixtures";

const DRAFT_KEY = "wayfarers:travel-profile:v1";
test("homepage navigation opens the preview and direct refresh needs no profile", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Trip details", exact: true })).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "Main navigation", exact: true });
  const discover = navigation.getByRole("link", { name: "Explore places", exact: true });
  await expect(discover).toHaveAttribute("href", "/recommendations");
  await discover.click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(page.getByRole("heading", { name: "Discover your next adventure." })).toBeVisible();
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

test("sample collection starts with three open favourites and fits the viewport", async ({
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
  await expect(page.getByText(/Showing three sample top interests/)).toBeVisible();
  await expect(page.locator("#rail-food > li")).toHaveCount(5);
  const image = page.locator("#rail-food img").first();
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
    )
    .toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-recommendations.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("uses real starred interests without changing the Stage 1 draft", async ({ page }) => {
  const profile = { ...validProfile(), topInterests: ["photography", "hiddenGems", "food"] };
  const raw = JSON.stringify({ version: 1, profileId, sessionId, step: 1, profile });
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: DRAFT_KEY,
    value: raw,
  });
  await page.goto("/recommendations");
  await expect(page.locator("main section").first()).toHaveAttribute(
    "data-category",
    "sightseeing",
  );
  expect(
    await page
      .locator("main section")
      .evaluateAll((sections) =>
        sections.slice(0, 3).map((section) => section.getAttribute("data-category")),
      ),
  ).toEqual(["sightseeing", "hiddenGems", "food"]);
  await expect(page.locator("#toggle-sightseeing")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#toggle-nature")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Your trip: Kyoto, Japan · Osaka, Japan")).toBeVisible();
  await expect(page.getByText(/Your starred interests set the order/)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), DRAFT_KEY)).toBe(raw);
  await page.getByRole("link", { name: "Wayfarers trip preferences" }).click();
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Travel interests", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Remove Photography & sightseeing from a top interest",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("3 of 3 selected")).toBeVisible();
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
  await expect(page.getByText(/Showing three sample top interests/)).toBeVisible();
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
