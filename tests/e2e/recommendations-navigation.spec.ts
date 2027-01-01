import { expect, test } from "@playwright/test";
import { mockRecommendationReads } from "../support/recommendations";

test.beforeEach(async ({ page }) => {
  await mockRecommendationReads(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("a category chosen at the document bottom survives late scroll notifications", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1200 });
  await page.goto("/recommendations");
  await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
  await page.evaluate(() => document.fonts.ready);
  await page.clock.install();

  const navigation = page.getByRole("navigation", { name: "Recommendation categories" });
  const shopping = navigation.locator('[data-category="shopping"]');
  await shopping.click();
  await expect(page.locator("#toggle-shopping")).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight)),
    )
    .toBeLessThan(4);

  // Reproduce another notification after the old 140ms scroll-settlement timer.
  await page.clock.runFor(160);
  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await page.clock.runFor(32);
  await expect(shopping).toHaveAttribute("aria-current", "location");

  // The explicit choice must also outlive the old 1200ms navigation timeout.
  await page.clock.fastForward(1500);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("scroll"));
  });
  await page.clock.runFor(32);
  await expect(shopping).toHaveAttribute("aria-current", "location");
  const bounds = await shopping.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(391);

  // A subsequent document scroll must resume ordinary section tracking.
  await page
    .locator("#discover-nature")
    .evaluate((section) => section.scrollIntoView({ behavior: "instant", block: "start" }));
  await page.clock.runFor(32);
  await expect(navigation.locator('[data-category="nature"]')).toHaveAttribute(
    "aria-current",
    "location",
  );
});

test("rapid category choices only focus and scroll to the newest choice", async ({ page }) => {
  await page.goto("/recommendations");
  await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
  const focused = await page.evaluate(async () => {
    const choices: string[] = [];
    const record = (event: FocusEvent) => {
      const id = (event.target as HTMLElement).id;
      if (id.startsWith("toggle-")) choices.push(id);
    };
    document.addEventListener("focusin", record);
    document.querySelector<HTMLAnchorElement>('nav [data-category="shopping"]')!.click();
    document.querySelector<HTMLAnchorElement>('nav [data-category="nature"]')!.click();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    document.removeEventListener("focusin", record);
    return choices;
  });
  expect(focused).toEqual(["toggle-nature"]);
  await expect(page.locator("#toggle-nature")).toBeFocused();
  await expect(page.locator('nav [data-category="nature"]')).toHaveAttribute(
    "aria-current",
    "location",
  );
});

test("resizing keeps the chosen category and its mobile navigation link visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto("/recommendations");
  await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
  const shopping = page.locator('nav [data-category="shopping"]');
  await shopping.click();
  await expect(page.locator("#toggle-shopping")).toBeFocused();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1200 });
    await expect(shopping).toHaveAttribute("aria-current", "location");
    if (width <= 900) {
      await expect
        .poll(async () => {
          const bounds = await shopping.boundingBox();
          return Boolean(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
        })
        .toBe(true);
    }
  }
});

for (const input of ["wheel", "touch", "keyboard", "scrollbar"] as const) {
  test(`${input} scrolling can interrupt an unfinished smooth category navigation`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Hold smooth motion before its first frame so interruption is deterministic.
    // All actual document scrolling and section tracking still use the browser.
    await page.addInitScript(() => {
      const original = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = function (options) {
        if (typeof options === "object" && options.behavior === "smooth") return;
        original.call(this, options);
      };
    });
    await page.goto("/recommendations");
    await expect(page.getByRole("status")).toHaveText("Recommendations ready.");
    await page.locator('nav [data-category="shopping"]').click();
    await expect(page.locator("#toggle-shopping")).toBeFocused();

    if (input === "wheel") {
      const distance = await page
        .locator("#discover-nature")
        .evaluate(
          (section) =>
            section.getBoundingClientRect().top -
            parseFloat(getComputedStyle(section).scrollMarginTop),
        );
      const main = await page.locator("main").boundingBox();
      await page.mouse.move(main!.x + main!.width / 2, 300);
      await page.mouse.wheel(0, distance);
      await expect(page.locator('nav [data-category="nature"]')).toHaveAttribute(
        "aria-current",
        "location",
      );
    } else {
      if (input === "keyboard") await page.keyboard.press("End");
      else {
        await page.evaluate((mode) => {
          if (mode === "touch") {
            const start = new Touch({
              identifier: 1,
              target: document.body,
              clientX: 180,
              clientY: 400,
            });
            const end = new Touch({
              identifier: 1,
              target: document.body,
              clientX: 180,
              clientY: 100,
            });
            window.dispatchEvent(new TouchEvent("touchstart", { touches: [start] }));
            window.dispatchEvent(new TouchEvent("touchmove", { touches: [end] }));
          } else {
            document.documentElement.dispatchEvent(
              new PointerEvent("pointerdown", { bubbles: true }),
            );
          }
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
        }, input);
      }
      await expect(page.locator('nav [data-category="hiddenGems"]')).toHaveAttribute(
        "aria-current",
        "location",
      );
    }
  });
}
