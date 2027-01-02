import { test, expect } from "@playwright/test";
import { mockRecommendationReads } from "../support/recommendations";

test("page arrows use fixed destinations and preserve an unfinished preferences draft without saving or generating", async ({
  page,
}) => {
  await mockRecommendationReads(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/") && request.method() !== "GET")
      writes.push(request.url());
  });
  await page.goto("/?edit=preferences");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled();
  await page.locator("#tripName").fill("Keep this unfinished draft");
  const nav = page.getByRole("navigation", { name: "Journey pages", exact: true });
  await expect(
    nav.getByRole("button", { name: "Previous page unavailable: first page" }),
  ).toBeDisabled();
  await nav.getByRole("link", { name: "Next page: Recommended places", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await expect(
    nav.getByRole("link", { name: "Previous page: Trip preferences", exact: true }),
  ).toHaveAttribute("href", "/?edit=preferences");
  await nav.getByRole("link", { name: "Next page: Final itinerary", exact: true }).click();
  await expect(page).toHaveURL(/\/itinerary$/);
  await expect(
    page.getByRole("heading", { name: "Your itinerary isn’t available here yet.", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import JSON", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Export JSON", exact: true })).toBeDisabled();
  await expect(
    nav.getByRole("button", { name: "Next page unavailable: last page" }),
  ).toBeDisabled();
  await nav.getByRole("link", { name: "Previous page: Recommended places", exact: true }).click();
  await nav.getByRole("link", { name: "Previous page: Trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/\/\?edit=preferences$/);
  await expect(page.locator("#tripName")).toHaveValue("Keep this unfinished draft");
  expect(writes).toEqual([]);
});

test("journey arrows stay separate from branding and maintain touch targets at narrow widths", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Checks every viewport explicitly.");
  test.setTimeout(90_000);
  await mockRecommendationReads(page);
  for (const url of ["/?edit=preferences", "/recommendations", "/itinerary/preview/files"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    for (const width of [320, 360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      const nav = page.getByRole("navigation", { name: "Journey pages", exact: true });
      await expect(nav).toBeInViewport();
      const box = (await nav.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      for (const arrow of await nav.locator("a,button").all()) {
        const b = (await arrow.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.width).toBeGreaterThanOrEqual(44);
      }
      if (width === 390 || width === 1440) {
        await page.screenshot({
          path: `test-results/84-navigation-${url.includes("preferences") ? "preferences" : url.includes("recommendations") ? "places" : "itinerary"}-${width}.png`,
        });
      }
    }
  }
});

test("recommendation loading keeps journey navigation available", async ({ page }) => {
  await mockRecommendationReads(page);
  await page.route("**/api/recommendations/latest/content", () => new Promise(() => {}));
  await page.goto("/recommendations");
  await expect(page.getByText("Opening your discoveries…", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Journey pages", exact: true })).toBeVisible();
});
