import { expect, test, type Locator, type Page } from "@playwright/test";

const cases = [
  { id: "completed", heading: "Your itinerary is ready to explore.", days: 2 },
  { id: "empty", heading: "Your next adventure starts here.", days: 0, button: "Create itinerary" },
  { id: "loading", heading: "Loading your itinerary…", days: 0, busy: true },
  { id: "refreshing", heading: "Refreshing your itinerary…", days: 2 },
  { id: "generating", heading: "Creating your itinerary…", days: 0, busy: true },
  { id: "updating", heading: "Updating your itinerary…", days: 2 },
  {
    id: "unavailable",
    heading: "This itinerary isn’t available.",
    days: 0,
    alert: true,
    button: "Retry loading itinerary",
  },
  {
    id: "unavailable-retained",
    heading: "This itinerary isn’t available.",
    days: 2,
    alert: true,
    button: "Retry loading itinerary",
  },
  {
    id: "load-error",
    heading: "We couldn’t load your itinerary.",
    days: 0,
    alert: true,
    button: "Retry loading itinerary",
  },
  {
    id: "load-error-retained",
    heading: "We couldn’t load your itinerary.",
    days: 2,
    alert: true,
    button: "Retry loading itinerary",
  },
  {
    id: "generation-error",
    heading: "We couldn’t finish your itinerary.",
    days: 0,
    alert: true,
    button: "Retry generation",
  },
  {
    id: "generation-error-retained",
    heading: "We couldn’t finish your itinerary.",
    days: 2,
    alert: true,
    button: "Retry generation",
  },
  { id: "quota", heading: "Your itinerary allowance is used up.", days: 2, alert: true },
  { id: "quota-no-reset", heading: "Your itinerary allowance is used up.", days: 0, alert: true },
  { id: "nonretryable-error", heading: "We couldn’t finish your itinerary.", days: 2, alert: true },
  { id: "long-content", heading: "Your itinerary is ready to explore.", days: 14 },
] as const;

async function selectState(page: Page, value: string) {
  await page.getByRole("combobox", { name: "Preview a page state" }).selectOption(value);
}

async function expectBelowMobileHeader(page: Page, target: Locator) {
  if (page.viewportSize()!.width > 900) return;
  const header = await page
    .getByRole("complementary", { name: "Itinerary navigation" })
    .boundingBox();
  const bounds = await target.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
}

const browserErrors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
});

test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page)).toEqual([]);
});

test("every sample state has the right announcement, controls and retained content", async ({
  page,
}) => {
  await page.goto("/itinerary/preview/states");
  await expect(page).toHaveTitle("Itinerary state previews | Wayfarers");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  await expect(page.getByRole("note", { name: "Sample preview" })).toContainText(
    "Demo actions send no requests",
  );
  for (const sample of cases) {
    await selectState(page, sample.id);
    const panel = page.getByRole("region", { name: sample.heading, exact: true });
    await expect(panel).toBeVisible();
    const announcement = panel.getByRole("alert" in sample ? "alert" : "status");
    await expect(announcement).toContainText(sample.heading);
    await expect(announcement).toHaveAttribute("aria-atomic", "true");
    await expect(page.getByRole("article")).toHaveCount(sample.days);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount("busy" in sample ? 1 : 0);
    if (sample.days && sample.id !== "completed" && sample.id !== "long-content") {
      await expect(announcement).toContainText("Your current itinerary is still available below.");
      await expect(page.getByRole("article", { name: "Day 1", exact: true })).toContainText(
        "Explore the palace buildings and gardens at Nijo Castle, Kyoto.",
      );
      await expect(page.getByRole("region", { name: "Daily itinerary" })).not.toHaveAttribute(
        "aria-busy",
        "true",
      );
    }
    if ("button" in sample) {
      await expect(panel.getByRole("button", { name: sample.button, exact: true })).toBeEnabled();
      await expect(panel.getByRole("button")).toHaveCount(1);
    } else await expect(panel.getByRole("button")).toHaveCount(0);
  }
  await selectState(page, "quota");
  const quota = page.locator("#itinerary-state");
  await expect(quota.locator("time")).toHaveAttribute("datetime", "2027-04-04T00:00:00Z");
  await expect(quota).toContainText("4 Apr 2027, 00:00 UTC");
  await selectState(page, "quota-no-reset");
  await expect(quota).toContainText("A reset time isn’t available. Please try again later.");
  await expect(quota.locator("time")).toHaveCount(0);
  await page.getByRole("button", { name: "Itinerary chat", exact: true }).click();
  const chat = page.getByRole("region", { name: "Itinerary chat", exact: true });
  await expect(chat).toContainText("Chat isn’t available in this preview.");
  await expect(
    chat.getByRole("button", { name: "Collapse itinerary chat", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("demo callbacks distinguish retrieval and generation without changing state or sending requests", async ({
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
  await page.goto("/itinerary/preview/states", { waitUntil: "networkidle" });
  for (const sample of cases) {
    await selectState(page, sample.id);
    if ("button" in sample) {
      const button = page.getByRole("button", { name: sample.button, exact: true });
      await button.focus();
      await page.keyboard.press("Enter");
      const feedback = page.getByRole("status", { name: "Demo action feedback" });
      await expect(feedback).toContainText(
        `Demo action 1: ${sample.button}. No request was sent; this sample state is unchanged.`,
      );
      await expect(button).toBeFocused();
      await page.keyboard.press("Space");
      await expect(feedback).toContainText(`Demo action 2: ${sample.button}.`);
      await expect(page.getByRole("combobox")).toHaveValue(sample.id);
      await expect(page.getByRole("article")).toHaveCount(sample.days);
      await expect(page.getByRole("heading", { name: sample.heading, exact: true })).toBeVisible();
    }
  }
  await page.reload({ waitUntil: "networkidle" });
  expect(requests).toEqual([]);
});

test("state selection and overview anchors preserve keyboard focus", async ({ page }) => {
  await page.goto("/itinerary/preview/states");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to itinerary", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expectBelowMobileHeader(
    page,
    page.getByRole("link", { name: "Back to Discover places", exact: true }),
  );
  const picker = page.getByRole("combobox", { name: "Preview a page state" });
  await picker.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("empty");
  await expect(picker).toBeFocused();
  expect(await picker.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
  const navigation = page.getByRole("navigation", { name: "Itinerary days" });
  await navigation.getByRole("link", { name: /Itinerary overview/ }).focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("region", { name: "Your next adventure starts here.", exact: true });
  await expect(panel).toBeFocused();
  await expect(panel.getByRole("heading")).toBeInViewport();
  await expectBelowMobileHeader(page, panel.getByRole("heading"));
  await picker.focus();
  await selectState(page, "updating");
  await expect(picker).toBeFocused();
  await navigation.getByRole("link", { name: /Day 2/ }).focus();
  await page.keyboard.press("Enter");
  const day = page.getByRole("article", { name: "Day 2", exact: true });
  await expect(day).toBeFocused();
  await expect(day.getByRole("heading", { name: "Day 2", exact: true })).toBeInViewport();
  await expectBelowMobileHeader(page, day.getByRole("heading", { name: "Day 2", exact: true }));
});

test("states and long content fit narrow layouts with reachable day links", async ({
  page,
}, testInfo) => {
  test.slow();
  test.skip(testInfo.project.name !== "desktop", "Checks every width explicitly.");
  await page.goto("/itinerary/preview/states");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const sample of cases) {
      await selectState(page, sample.id);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      for (const locator of [page.locator("#itinerary-state"), page.getByRole("combobox")]) {
        const bounds = await locator.boundingBox();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      }
      for (const button of await page.locator("#itinerary-state").getByRole("button").all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      if (
        ["loading", "empty", "generation-error-retained", "quota"].includes(sample.id) &&
        [390, 1440].includes(width)
      ) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: `test-results/itinerary-state-${sample.id}-${width}.png`,
          fullPage: true,
        });
      }
    }
    await selectState(page, "long-content");
    const dayOne = page.getByRole("article", { name: "Day 1", exact: true });
    await expect(dayOne.getByText("Other stops", { exact: true })).toBeVisible();
    await expect(
      dayOne
        .getByRole("region", { name: "Day 1 accommodation", exact: true })
        .getByRole("listitem"),
    ).toHaveCount(2);
    await expect(
      dayOne
        .getByRole("region", { name: "Day 1 practical notes", exact: true })
        .getByRole("listitem"),
    ).toHaveCount(2);
    const lastLink = page
      .getByRole("navigation", { name: "Itinerary days" })
      .getByRole("link", { name: /Day 14/ });
    await lastLink.focus();
    await expect(lastLink).toBeInViewport();
    await page.keyboard.press("Enter");
    const lastDay = page.getByRole("article", { name: "Day 14", exact: true });
    await expect(lastDay).toBeFocused();
    await expect(lastDay.getByRole("heading", { name: "Day 14", exact: true })).toBeInViewport();
    await expectBelowMobileHeader(
      page,
      lastDay.getByRole("heading", { name: "Day 14", exact: true }),
    );
  }
});
