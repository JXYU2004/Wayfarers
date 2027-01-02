import { expect, test } from "@playwright/test";
import example from "../../docs/stage-3/itinerary-example.json" with { type: "json" };

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("the sample itinerary renders every contracted field and identifies its preview status", async ({
  page,
}) => {
  await page.goto("/itinerary/preview");
  await expect(page).toHaveTitle("Itinerary preview | Wayfarers");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kyoto, day by day.");
  await expect(page.getByRole("note", { name: "Sample preview" })).toContainText(
    "It hasn’t been generated or saved for your trip.",
  );
  await expect(page.getByText("Sample itinerary", { exact: true })).toBeVisible();
  for (const [index, day] of example.days.entries()) {
    const article = page.getByRole("article", { name: `Day ${index + 1}`, exact: true });
    await expect(article.locator("time")).toHaveAttribute("datetime", day.date);
    for (const period of ["morning", "afternoon", "evening"] as const) {
      for (const entry of day.activities[period]) await expect(article).toContainText(entry);
    }
    for (const meal of [day.food.breakfast, day.food.lunch, day.food.dinner, ...day.food.others]) {
      if (meal) await expect(article).toContainText(meal);
    }
    for (const entry of [...day.accommodations, ...day.additional_remarks]) {
      await expect(article).toContainText(entry);
    }
  }
  await expect(
    page.getByRole("article", { name: "Day 1", exact: true }).locator("time"),
  ).toHaveText("Sat 3 Apr");
  await expect(
    page.getByRole("article", { name: "Day 2", exact: true }).locator("time"),
  ).toHaveText("Sun 4 Apr");
});

test("empty activity blocks, absent meals and empty lists have honest readable fallbacks", async ({
  page,
}) => {
  await page.goto("/itinerary/preview");
  const dayOne = page.getByRole("article", { name: "Day 1", exact: true });
  const dayTwo = page.getByRole("article", { name: "Day 2", exact: true });
  await expect(dayOne.getByRole("region", { name: "Day 1 activities", exact: true })).toContainText(
    "No activities planned.",
  );
  await expect(
    dayOne
      .getByRole("region", { name: "Day 1 food and drink", exact: true })
      .getByText("No suggestion.", { exact: true }),
  ).toHaveCount(2);
  await expect(
    dayTwo.getByRole("region", { name: "Day 2 accommodation", exact: true }),
  ).toContainText("No accommodation listed.");
  await expect(
    dayTwo.getByRole("region", { name: "Day 2 practical notes", exact: true }),
  ).toContainText("No extra notes.");
  expect(await page.locator("body").innerText()).not.toMatch(/\b(?:undefined|null)\b/);
});

test("day links and collapsible chat work by keyboard without business requests", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.startsWith("/api/") ||
      url.hostname.endsWith("supabase.co") ||
      url.hostname === "generativelanguage.googleapis.com"
    ) {
      requests.push(`${request.method()} ${url.pathname}`);
    }
  });
  await page.goto("/itinerary/preview", { waitUntil: "networkidle" });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to itinerary", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  const navigation = page.getByRole("navigation", { name: "Itinerary days" });
  await navigation.getByRole("link", { name: /Day 2/ }).focus();
  await page.keyboard.press("Enter");
  const secondDay = page.getByRole("article", { name: "Day 2", exact: true });
  await expect(secondDay).toBeFocused();
  await expect(secondDay.getByRole("heading", { name: "Day 2", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "Itinerary chat", exact: true }).focus();
  await page.keyboard.press("Enter");
  const chat = page.getByRole("region", { name: "Itinerary chat", exact: true });
  await expect(chat.getByRole("heading", { name: "Itinerary chat", exact: true })).toBeFocused();
  await expect(chat).toContainText("Chat isn’t available in this preview.");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(
    chat.getByRole("button", { name: "Collapse itinerary chat", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Collapse chat", exact: true }).click();
  await expect(chat).not.toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to Discover places", exact: true }),
  ).toHaveAttribute("href", "/recommendations");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kyoto, day by day.");
  expect(requests).toEqual([]);
});

test("all five daily fields remain readable across narrow, tablet and desktop widths", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Checks each width explicitly.");
  await page.goto("/itinerary/preview");
  await page.evaluate(() => document.fonts.ready);
  const dayOne = page.getByRole("article", { name: "Day 1", exact: true });
  for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    for (const label of ["activities", "food and drink", "accommodation", "practical notes"]) {
      const field = dayOne.getByRole("region", { name: `Day 1 ${label}`, exact: true });
      await expect(field).toBeVisible();
      const bounds = await field.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
    for (const link of await page
      .getByRole("navigation", { name: "Itinerary days" })
      .getByRole("link")
      .all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    if (width === 390 || width === 1440) {
      await page.screenshot({
        path: `test-results/itinerary-preview-${width}.png`,
        fullPage: true,
      });
      await page.screenshot({ path: `test-results/itinerary-preview-${width}-viewport.png` });
    }
  }
});
