import { test, expect, type Page } from "@playwright/test";

const route = "/itinerary/preview/files";
const currentPlan = (page: Page) => page.locator('section[aria-label="Daily itinerary"]');
const dialog = (page: Page) => page.getByRole("dialog", { name: "Review before replacing." });
async function chooseImport(page: Page, value: string) {
  const open = await dialog(page).isVisible();
  await page
    .getByRole("combobox", {
      name: open ? "Import demonstration state" : "Preview an import state",
      exact: true,
    })
    .selectOption(value);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("file selection forwards only the File callback, including reselecting the same invalid contents", async ({
  page,
}) => {
  const requests: string[] = [],
    errors: string[] = [],
    downloads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.startsWith("/api/") ||
      url.hostname.endsWith("supabase.co") ||
      url.hostname.includes("googleapis.com")
    )
      requests.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await page.addInitScript(() => {
    for (const method of ["text", "arrayBuffer", "stream"])
      Object.defineProperty(File.prototype, method, {
        value() {
          throw new Error("File processing is forbidden in this UI preview");
        },
      });
    window.FileReader = class {
      constructor() {
        throw new Error("FileReader is forbidden in this UI preview");
      }
    } as unknown as typeof FileReader;
  });
  await page.goto(route, { waitUntil: "networkidle" });
  const before = await currentPlan(page).textContent();
  const storage = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  await page.getByRole("button", { name: "Import JSON", exact: true }).click();
  const chooser = dialog(page).getByLabel("Choose itinerary JSON file", { exact: true });
  await expect(chooser).toHaveAttribute("accept", ".json,application/json");
  await expect(dialog(page)).toContainText("does not confirm file validity");
  const file = {
    name: "untrusted-file.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("THIS IS NOT JSON"),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await chooseImport(page, "choose");
    await chooser.setInputFiles(file);
    await expect(
      dialog(page).getByRole("status").filter({ hasText: "Checking the selected file" }),
    ).toBeVisible();
    await expect(dialog(page)).toContainText(file.name);
    await expect(chooser).toBeDisabled();
    await expect(dialog(page).getByRole("alert")).toHaveCount(0);
    expect(await currentPlan(page).textContent()).toBe(before);
  }
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Export JSON", exact: true }).click();
  await expect(page.getByRole("button", { name: "Exporting…", exact: true })).toBeDisabled();
  expect(
    await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } })),
  ).toEqual(storage);
  expect(await currentPlan(page).textContent()).toBe(before);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  expect(downloads).toEqual([]);
});

test("export availability, failure and retry are supplied sample states", async ({ page }) => {
  await page.goto(route);
  const before = await currentPlan(page).textContent();
  const picker = page.getByRole("combobox", { name: "Preview an export state" });
  await expect(page.getByRole("button", { name: "Export JSON", exact: true })).toBeEnabled();
  await picker.selectOption("unavailable");
  await expect(page.getByRole("button", { name: "Export JSON", exact: true })).toBeDisabled();
  await expect(page.getByText("Sample: no exportable itinerary is available.")).toBeVisible();
  await picker.selectOption("error");
  await expect(page.getByRole("alert").filter({ hasText: "Export failed" })).toContainText(
    "Export failed",
  );
  await page.getByRole("button", { name: "Retry export", exact: true }).click();
  await expect(picker).toHaveValue("exporting");
  await expect(
    page.getByRole("status").filter({ hasText: "Sample export in progress" }),
  ).toBeVisible();
  await expect(page.getByRole("status", { name: "File demo action feedback" })).toContainText(
    "Export retried",
  );
  expect(await currentPlan(page).textContent()).toBe(before);
});

test("review reuses the full renderer, traps dialog focus and restores the import trigger on cancellation", async ({
  page,
}) => {
  await page.goto(route);
  const before = await currentPlan(page).textContent();
  const trigger = page.getByRole("button", { name: "Import JSON", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const modal = dialog(page);
  await expect(modal.getByRole("button", { name: "Close import", exact: true })).toBeFocused();
  await chooseImport(page, "preview");
  await expect(modal).toContainText("You have one saved itinerary.");
  await expect(modal).toContainText("does not add another saved trip");
  const preview = modal.getByRole("region", { name: "Imported itinerary preview", exact: true });
  await expect(preview.getByRole("article")).toHaveCount(2);
  for (const text of [
    "Explore the palace buildings",
    "Nishiki Market",
    "Stay near Kyoto Station",
    "Confirm ticket availability",
  ])
    await expect(preview).toContainText(text);
  expect(await currentPlan(page).textContent()).toBe(before);
  const ids = await page.locator("[id]").evaluateAll((elements) => elements.map((e) => e.id));
  expect(new Set(ids).size).toBe(ids.length);
  await modal.getByRole("button", { name: "Close import", exact: true }).focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest("dialog")?.open)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(modal).not.toBeVisible();
  await expect(trigger).toBeFocused();
  expect(await currentPlan(page).textContent()).toBe(before);
  await trigger.click();
  await chooseImport(page, "preview");
  await modal.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(await currentPlan(page).textContent()).toBe(before);
});

test("replacement requires confirmation, with saving, recovery and success demonstrations preserving current content", async ({
  page,
}) => {
  await page.goto(route);
  const before = await currentPlan(page).textContent();
  await chooseImport(page, "preview");
  const modal = dialog(page);
  await modal.getByRole("button", { name: "Replace current itinerary", exact: true }).click();
  await expect(modal.getByRole("button", { name: "Replacing…", exact: true })).toBeDisabled();
  await expect(modal.getByRole("status", { name: "Import demo action feedback" })).toContainText(
    "Demo action 1: Replacement confirmed",
  );
  await expect(modal.getByLabel("Choose itinerary JSON file", { exact: true })).toBeDisabled();
  await chooseImport(page, "save-error");
  await expect(modal.getByRole("alert")).toContainText("Your current itinerary is unchanged");
  await modal.getByRole("button", { name: "Retry replacement", exact: true }).click();
  await expect(modal.getByRole("status", { name: "Import demo action feedback" })).toContainText(
    "Demo action 2: Replacement retried",
  );
  expect(await currentPlan(page).textContent()).toBe(before);
  await chooseImport(page, "success");
  await expect(
    modal.getByRole("status").filter({ hasText: "Sample replacement complete." }),
  ).toContainText("nothing was saved");
  await modal.getByRole("button", { name: "Close review", exact: true }).click();
  expect(await currentPlan(page).textContent()).toBe(before);
});

test("invalid, unsupported and oversized file states announce errors without accepting replacement", async ({
  page,
}) => {
  await page.goto(route);
  const before = await currentPlan(page).textContent();
  for (const [kind, message] of [
    ["invalid", "This file couldn’t be used."],
    ["unsupported", "This file version isn’t supported."],
    ["oversized", "This file is too large."],
  ]) {
    await chooseImport(page, kind);
    await expect(dialog(page).getByRole("alert")).toContainText(message);
    await expect(dialog(page)).toContainText("kyoto-itinerary.json");
    await expect(
      dialog(page).getByRole("button", { name: "Replace current itinerary", exact: true }),
    ).toHaveCount(0);
    expect(await currentPlan(page).textContent()).toBe(before);
    await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

test("chat toggle reflows without covering the plan, restores focus and keeps sample controls reachable", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Checks each viewport explicitly.");
  test.setTimeout(90_000);
  await page.goto(route);
  await page.evaluate(() => document.fonts.ready);
  const before = await currentPlan(page).textContent();
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const toggle = page.getByRole("button", { name: "Itinerary chat", exact: true });
    const closedWidth = (await currentPlan(page).boundingBox())!.width;
    await toggle.click();
    const panel = page.getByRole("region", { name: "Itinerary chat", exact: true });
    const heading = panel.getByRole("heading", { name: "Itinerary chat", exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    if (width <= 900) {
      const header = await page
        .getByRole("complementary", { name: "Itinerary navigation", exact: true })
        .boundingBox();
      expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const p = (await currentPlan(page).boundingBox())!,
      c = (await panel.boundingBox())!;
    if (width >= 1200) {
      expect(p.x + p.width).toBeLessThanOrEqual(c.x);
      expect(p.width).toBeLessThan(closedWidth);
    } else expect(c.y + c.height).toBeLessThanOrEqual(p.y);
    expect(await currentPlan(page).textContent()).toBe(before);
    if ([390, 1440].includes(width))
      await page.screenshot({ path: `test-results/84-chat-open-${width}.png` });
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(panel).not.toBeVisible();
    if ([390, 1440].includes(width)) {
      await page.locator("main").evaluate((e) => e.scrollIntoView({ block: "start" }));
      await page.screenshot({ path: `test-results/84-files-${width}.png` });
    }
    await chooseImport(page, "preview");
    if ([390, 1440].includes(width))
      await page.screenshot({ path: `test-results/84-import-review-${width}.png` });
    await dialog(page).getByRole("checkbox", { name: "Long import preview (14 days)" }).check();
    await expect(dialog(page).getByRole("article")).toHaveCount(14);
    const dimensions = await dialog(page).evaluate((e) => ({
      inside: e.scrollWidth <= e.clientWidth + 1,
      left: e.getBoundingClientRect().left,
      right: e.getBoundingClientRect().right,
    }));
    expect(dimensions.inside).toBe(true);
    expect(dimensions.left).toBeGreaterThanOrEqual(0);
    expect(dimensions.right).toBeLessThanOrEqual(width);
    await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await currentPlan(page).textContent()).toBe(before);
  }
});
