import { expect, test, type Locator } from "@playwright/test";
import { confirmedProfile, userId, validProfile } from "../fixtures";
import { collection, mockRecommendationReads, summary } from "../support/recommendations";
import { mockRecommendations } from "../../src/lib/recommendations/mock-places";
import { responseCategoryMap } from "../../src/lib/recommendations/results";

const widths = [360, 390, 430, 768, 1024, 1280, 1440, 1920];

async function expectInViewport(locator: Locator, width: number) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
}

async function expectCardControls(card: Locator) {
  const plus = card.getByRole("button", { name: "Add to itinerary", exact: true });
  const heart = card.locator("[data-bookmark-control]");
  await expect(plus).toBeInViewport();
  await expect(heart).toBeInViewport();
  await expect(plus).toHaveAttribute("aria-disabled", "true");
  await expect(plus).toHaveAttribute("title", "Add to itinerary (coming soon)");
  const layout = await card.evaluate((element) => {
    const add = element.querySelector<HTMLButtonElement>('button[aria-label="Add to itinerary"]')!;
    const save = element.querySelector<HTMLButtonElement>("[data-bookmark-control]")!;
    const image = save.parentElement!.getBoundingClientRect();
    const label = save.parentElement!.querySelector("span")!.getBoundingClientRect();
    const a = add.getBoundingClientRect();
    const b = save.getBoundingClientRect();
    const styleA = getComputedStyle(add);
    const styleB = getComputedStyle(save);
    return {
      plusSize: [a.width, a.height],
      heartSize: [b.width, b.height],
      offsets: [a.left - image.left, image.right - b.right, a.top - image.top, b.top - image.top],
      separate: a.right < b.left && a.bottom < label.top && b.bottom < label.top,
      plusStyle: [styleA.backgroundColor, styleA.borderRadius, styleA.color],
      heartStyle: [styleB.backgroundColor, styleB.borderRadius, styleB.color],
      plusIcon: add.querySelector("svg")!.getBoundingClientRect().width,
      heartIcon: save.querySelector("svg")!.getBoundingClientRect().width,
    };
  });
  expect(layout.plusSize).toEqual([44, 44]);
  expect(layout.plusSize).toEqual(layout.heartSize);
  expect(layout.offsets).toEqual([9, 9, 9, 9]);
  expect(layout.separate).toBe(true);
  expect(layout.plusStyle).toEqual(layout.heartStyle);
  expect(layout.plusIcon).toBe(21);
  expect(layout.plusIcon).toBe(layout.heartIcon);
}

test.beforeEach(async ({ page }) => {
  await mockRecommendationReads(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("itinerary placeholder is keyboard-focusable and activation leaves application state unchanged", async ({
  page,
}) => {
  await page.goto("/recommendations");
  await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
  await expect(page.getByRole("tab", { name: "Bookmarks 0", exact: true })).toBeVisible();
  const card = page.locator("#rail-food article").first();
  const plus = card.getByRole("button", { name: "Add to itinerary", exact: true });
  const heart = card.locator("[data-bookmark-control]");
  await expect(heart).toBeEnabled();
  await heart.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(plus).toBeFocused();
  expect(
    await plus.evaluate((button) => ({
      focusVisible: button.matches(":focus-visible"),
      outline: getComputedStyle(button).outlineStyle,
      nativeDisabled: (button as HTMLButtonElement).disabled,
    })),
  ).toEqual({ focusVisible: true, outline: "solid", nativeDisabled: false });

  const snapshot = () =>
    page.evaluate(() => ({
      url: location.href,
      local: { ...localStorage },
      session: { ...sessionStorage },
      bookmarks: document.getElementById("bookmarks-tab")?.textContent,
      hearts: [...document.querySelectorAll("[data-bookmark-control]")].map((button) =>
        button.getAttribute("aria-pressed"),
      ),
      expanded: [...document.querySelectorAll("#recommendations-panel [aria-expanded]")].map(
        (button) => [button.id, button.getAttribute("aria-expanded")],
      ),
      selectedTab: document.querySelector('[role="tab"][aria-selected="true"]')?.id,
    }));
  const before = await snapshot();
  const requests: string[] = [];
  const record = (request: import("@playwright/test").Request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  };
  page.on("request", record);
  await plus.press("Enter");
  await plus.press("Space");
  await plus.evaluate((button) => (button as HTMLButtonElement).click());
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(await snapshot()).toEqual(before);
  expect(requests).toEqual([]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(plus).not.toHaveAttribute("aria-pressed");
  page.off("request", record);
});

test("history keeps its latest-collection recovery action when current content is unavailable", async ({
  page,
}) => {
  await page.route("**/api/recommendations/latest/content", (route) =>
    route.fulfill({ json: { recommendation: null } }),
  );
  await page.route("**/api/recommendations/history?id=*", (route) =>
    route.fulfill({
      json: { ownerId: userId, recommendation: { ...collection, destinations: ["France"] } },
    }),
  );
  await page.goto("/recommendations");
  await page.getByRole("button", { name: "Back to latest", exact: true }).click();
  await expect(page.locator("#rail-food")).toContainText(
    collection.response.categories.food_and_drinks[0].place_name,
  );
  await expect(page.getByText("France", { exact: true })).toBeVisible();
});

test("all eight widths keep discovery controls readable and recommendations near the top", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Exercises each viewport explicitly.");
  test.setTimeout(90_000);
  const preview = structuredClone(collection);
  preview.tripName = "Japan spring escape";
  for (const [key, category] of Object.entries(responseCategoryMap)) {
    const place = mockRecommendations.find((candidate) => candidate.category === category)!;
    preview.response.categories[key as keyof typeof responseCategoryMap] = [
      {
        place_name: place.name,
        tags: place.tags,
        description: place.description,
        personalised_reason: `A little inspiration for your interest in ${category === "food" ? "local food and markets" : category}.`,
      },
    ];
  }
  await page.route("**/api/trips", (route) =>
    route.fulfill({
      json: {
        profile: confirmedProfile({
          ...validProfile(),
          destinations: ["Japan"],
          topInterests: ["food", "nature", "culture"],
        }),
      },
    }),
  );
  await page.route("**/api/recommendations/latest/content", (route) =>
    route.fulfill({ json: { recommendation: preview } }),
  );
  await page.route("**/api/recommendations/history*", (route) =>
    route.fulfill({
      json: { ownerId: userId, history: [{ ...summary(preview), destinations: ["Japan"] }] },
    }),
  );

  for (const width of widths) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto("/recommendations");
      const tabs = page.getByRole("tablist", { name: "Explore your collections" });
      const history = page.getByRole("combobox", { name: "History", exact: true });
      const refresh = page.getByRole("button", { name: "Refresh history", exact: true });
      const navigation = page.getByRole("navigation", { name: "Recommendation categories" });
      await expect(
        page.getByRole("heading", { name: "Discover places", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
      await expect(page.getByText("8 categories · 8 places")).toBeVisible();
      await expect(page.locator("#recommendations-panel section")).toHaveCount(8);
      await expect(navigation.getByRole("link")).toHaveCount(8);
      await expect(navigation.getByText("Top interest", { exact: true })).toHaveCount(3);
      await expect(page.locator("#recommendations-panel section").first()).toHaveAttribute(
        "data-category",
        "food",
      );
      await expect(page.locator("#rail-food > li")).toHaveCount(1);
      await expect(history).toBeEnabled();
      for (const control of [tabs, history, refresh, page.locator("h1")]) {
        await expectInViewport(control, width);
      }
      const firstCard = await page.locator("#rail-food article").boundingBox();
      expect(firstCard!.y).toBeLessThan(width <= 900 ? 580 : 480);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const tabBounds = await tabs.boundingBox();
      const historyBounds = await history.boundingBox();
      if (width <= 600) expect(historyBounds!.y).toBeGreaterThan(tabBounds!.y + tabBounds!.height);
      if (width >= 1280) expect(historyBounds!.x).toBeGreaterThan(tabBounds!.x + tabBounds!.width);

      if (width === 390 || width === 1440) {
        await page.evaluate(() => document.fonts.ready);
        await expect
          .poll(() =>
            page.locator("#rail-food img").evaluate((img: HTMLImageElement) => img.complete),
          )
          .toBe(true);
        await page.locator("#rail-food article").screenshot({
          path: `test-results/itinerary-card-${width}.png`,
        });
        await page.screenshot({
          path: `test-results/discover-${width}.png`,
          fullPage: true,
        });
        await page.screenshot({
          path: `test-results/discover-${width}-preview.png`,
        });
      }

      await refresh.click();
      await expect(history).toBeEnabled();
      await expect(
        page.getByRole("region", { name: "Recommendation history", exact: true }),
      ).toBeEmpty();
      const bookmarks = page.getByRole("tab", { name: "Bookmarks 0", exact: true });
      await bookmarks.click();
      await expect(page.getByRole("tabpanel", { name: "Bookmarks 0", exact: true })).toBeVisible();
      await expect(history).toBeVisible();
      await page.getByRole("tab", { name: "Recommendations", exact: true }).click();

      for (const category of Object.values(responseCategoryMap)) {
        await navigation.locator(`[data-category="${category}"]`).click();
        await expect(navigation.locator(`[data-category="${category}"]`)).toHaveAttribute(
          "aria-current",
          "location",
        );
        await expect(page.locator(`#toggle-${category}`)).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator(`#rail-${category} > li`)).toHaveCount(1);
        await expectCardControls(page.locator(`#rail-${category} article`).first());
        if (width <= 900) {
          const categoryLink = navigation.locator(`[data-category="${category}"]`);
          await expectInViewport(categoryLink, width);
          const bounds = await categoryLink.boundingBox();
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
        }
      }
    });
  }
});

test("long trip details wrap without pushing controls outside any requested viewport", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Exercises each viewport explicitly.");
  const longCollection = {
    ...collection,
    tripName: "A long-awaited journey with family across some of our favourite destinations",
  };
  await page.route("**/api/recommendations/latest/content", (route) =>
    route.fulfill({ json: { recommendation: longCollection } }),
  );
  await page.route("**/api/trips", (route) =>
    route.fulfill({
      json: {
        profile: confirmedProfile({
          ...validProfile(),
          destinations: ["United States", "United Kingdom", "United Arab Emirates"],
        }),
      },
    }),
  );
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/recommendations");
    const metadata = page.getByRole("region", {
      name: "Saved recommendation collection",
      exact: true,
    });
    await expect(metadata).toContainText(longCollection.tripName);
    await expectInViewport(metadata, width);
    await expectInViewport(page.getByRole("combobox", { name: "History", exact: true }), width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});
