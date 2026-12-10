import { test, expect, type Page } from "@playwright/test";
import { confirmedProfile, unfinishedDraft, validProfile } from "../fixtures";

import { DRAFT_PREFIX, latestDraft, storedDrafts } from "../support/drafts";
async function start(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeEnabled();
}
async function fillTrip(page: Page) {
  await page.locator("#tripName").fill("Spring holiday");
  await page.locator("#destination").fill("Japan");
  await page.locator("#destination").press("Enter");
  await page.locator("#destination").fill("Italy");
  await page.getByRole("button", { name: "Add destination", exact: true }).click();
  await page.locator("#departureDate").fill("2027-04-03");
  await page.locator("#returnDate").fill("2027-04-10");
  await page.locator("#startingLocation").fill("Kyoto");
  await page.locator("#endingLocation").fill("Osaka");
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}

test("draft headers retain unlocked sections after going back and refreshing", async ({ page }) => {
  await start(page);
  const trip = page.getByRole("button", { name: "Step 1: Trip", exact: true });
  const interests = page.getByRole("button", { name: "Step 2: Interests", exact: true });
  const style = page.getByRole("button", { name: "Step 3: Style", exact: true });
  const preferences = page.getByRole("button", { name: "Step 4: Preferences", exact: true });
  await expect(trip).toBeEnabled();
  for (const header of [interests, style, preferences]) await expect(header).toBeDisabled();
  await fillTrip(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Nature lover", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Travel style", exact: true })).toBeVisible();
  await trip.click();
  await expect(style).toBeEnabled();
  await expect(preferences).toBeDisabled();
  await style.click();
  await expect(page.getByRole("heading", { name: "Travel style", exact: true })).toBeVisible();
  await trip.click();
  await page.locator("#startingLocation").fill("");
  await expect
    .poll(() => latestDraft(page).then((draft) => [draft?.step, draft?.furthestStep]))
    .toEqual([0, 2]);
  await expect
    .poll(() => latestDraft(page).then((draft) => draft?.profile.startingLocation))
    .toBe("");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Trip details", exact: true })).toBeVisible();
  await expect(page.locator("#startingLocation")).toHaveValue("");
  await expect(interests).toBeEnabled();
  await expect(style).toBeEnabled();
  await expect(preferences).toBeDisabled();
  await style.click();
  await expect(page.getByRole("heading", { name: "Travel style", exact: true })).toBeVisible();
});

test("country dropdown filters below the input and supports selection and keyboard controls", async ({
  page,
}) => {
  await start(page);
  await expect(page.locator("#tripName")).toHaveAttribute("placeholder", "e.g. Japan Trip");
  const input = page.getByRole("combobox", { name: "Destinationsrequired" });
  await input.fill("apan");
  await expect(page.getByText("No matching countries.", { exact: true })).toBeVisible();
  await input.fill("jap");
  const list = page.getByRole("listbox", { name: "Countries" });
  await expect(list.getByRole("option")).toHaveText(["Japan"]);
  const inputBox = (await input.boundingBox())!;
  const listBox = (await list.boundingBox())!;
  expect(listBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);
  await list.getByRole("option", { name: "Japan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove Japan", exact: true })).toBeVisible();
  await expect(list).toBeHidden();
  await input.fill("ind");
  await expect(list.getByRole("option")).toHaveText(["India", "Indonesia"]);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-activedescendant", "country-option-1");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "Remove Indonesia", exact: true })).toBeVisible();
  await input.fill("jap");
  await expect(page.getByText("No matching countries.", { exact: true })).toBeVisible();
  await input.press("Escape");
  await expect(list).toBeHidden();
  await input.fill("ital");
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(page.getByRole("button", { name: "Remove Italy", exact: true })).toBeVisible();
  await input.click();
  await expect(list).toBeVisible();
  await input.press("Tab");
  await expect(list).toBeHidden();
  await noOverflow(page);
});

test("Tab accepts the first country suggestion or highlighted option without trapping focus", async ({
  page,
}) => {
  await start(page);
  const input = page.getByRole("combobox", { name: "Destinationsrequired" });
  const list = page.getByRole("listbox", { name: "Countries" });
  await input.fill("aus");
  await expect(list.getByRole("option")).toHaveText(["Australia", "Austria"]);
  await input.press("Tab");
  await expect(page.getByRole("button", { name: "Remove Australia", exact: true })).toBeVisible();
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("");
  await expect(list).toBeHidden();
  await input.fill("ind");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("Tab");
  await expect(page.getByRole("button", { name: "Remove Indonesia", exact: true })).toBeVisible();
  await expect(input).not.toBeFocused();
  await expect(page.locator(".destination-tag")).toHaveCount(2);
  await input.click();
  await input.press("Tab");
  await expect(page.locator(".destination-tag")).toHaveCount(2);
  await input.fill("Invented country");
  await input.press("Tab");
  await expect(input).not.toBeFocused();
  await expect(page.locator(".destination-tag")).toHaveCount(2);
  await input.fill("jap");
  await input.press("Shift+Tab");
  await expect(input).not.toBeFocused();
  await expect(page.locator(".destination-tag")).toHaveCount(2);
});

test("trip name comes first and destinations accept only catalogue countries", async ({ page }) => {
  await start(page);
  await expect(page.locator(".step-body input").first()).toHaveAttribute("id", "tripName");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("Enter a trip name.", { exact: true })).toBeVisible();
  await page.locator("#destination").fill("Invented country");
  await expect(page.getByRole("button", { name: "Add destination", exact: true })).toBeDisabled();
  await page.locator("#destination").press("Enter");
  await expect(page.getByText("Choose a country from the list.", { exact: true })).toBeVisible();
  await expect(page.locator(".destination-tag")).toHaveCount(0);
  await page.locator("#destination").fill(" japan ");
  await page.locator("#destination").press("Enter");
  await expect(page.getByRole("button", { name: "Remove Japan", exact: true })).toBeVisible();
  await page.locator("#destination").fill("Japan");
  await page.locator("#destination").press("Enter");
  await expect(
    page.getByText("This destination is already on your list.", { exact: true }),
  ).toBeVisible();
  await page.locator("#destination").fill("Bonaire, Sint Eustatius and Saba");
  await page.locator("#destination").press("Enter");
  await expect(
    page.getByRole("button", { name: "Remove Bonaire, Sint Eustatius and Saba", exact: true }),
  ).toBeVisible();
});

test("older drafts retain answers and reopen page one for the new requirements", async ({
  page,
}) => {
  const draft = unfinishedDraft();
  const raw = JSON.stringify({
    ...draft,
    profile: { ...draft.profile, tripName: undefined, destinations: ["Kyoto, Japan"] },
  });
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: DRAFT_PREFIX + draft.revision,
    value: raw,
  });
  await start(page);
  await expect(page.locator("#tripName")).toHaveValue("");
  await expect(page.locator("#startingLocation")).toHaveValue(draft.profile.startingLocation);
  await expect(
    page.getByRole("button", { name: "Remove Kyoto, Japan", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("Enter a trip name.", { exact: true })).toBeVisible();
  await expect(page.getByText("Choose a country from the list.", { exact: true })).toBeVisible();
});

test("local scenic background loads behind a readable sharp form", async ({ page }, testInfo) => {
  const imageResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/images/alpine-lake.jpg",
  );
  await start(page);
  expect((await imageResponse).status()).toBe(200);
  await expect(page.locator(".app-panel")).toBeVisible();
  await expect(page.locator(".scenic-background")).toBeVisible();
  await expect(page.locator(".app-panel")).toHaveCSS("filter", "none");
  const coversViewport = () =>
    page.locator(".scenic-background").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.x <= 0 &&
        rect.y <= 0 &&
        rect.right >= window.innerWidth &&
        rect.bottom >= window.innerHeight
      );
    });
  expect(await coversViewport()).toBe(true);
  await noOverflow(page);
  await page.screenshot({ path: `test-results/${testInfo.project.name}-scenic.png` });
  await page.getByRole("button", { name: "Continue", exact: true }).scrollIntoViewIfNeeded();
  expect(await coversViewport()).toBe(true);
  await page.screenshot({ path: `test-results/${testInfo.project.name}-scenic-bottom.png` });
});

test("four steps validate, preserve answers, review, edit and report unconfigured database", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await start(page);
  await page.screenshot({ path: `test-results/${testInfo.project.name}-trip.png`, fullPage: true });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("Add at least one destination.", { exact: true })).toBeVisible();
  await expect(page.getByText("Choose a valid date.")).toHaveCount(2);
  await fillTrip(page);
  await page.locator("#returnDate").fill("2027-04-02");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("Your return date must be after your departure date.")).toBeVisible();
  await page.locator("#returnDate").fill("2027-04-10");
  await expect(page.getByText("8 days, 7 nights", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "More travellers" }).click();
  await page.getByText("Friends", { exact: true }).click();
  await page.getByText("Public transport", { exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Travel interests" })).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByText("Choose your three favourite interests using the stars."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Nature lover", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Nature & scenery", exact: true })).toHaveValue(
    "10",
  );
  await page.getByRole("slider", { name: "Nature & scenery", exact: true }).press("ArrowLeft");
  await expect(page.getByRole("slider", { name: "Nature & scenery", exact: true })).toHaveValue(
    "9",
  );
  await page
    .getByRole("button", {
      name: "Remove Photography & sightseeing from a top interest",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Select Food & local experiences as a top interest", exact: true })
    .click();
  await expect(page.getByText("3 of 3 selected")).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-interests.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.locator("#travellers")).toHaveValue("3");
  await expect(page.getByRole("button", { name: "Remove Japan", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Nature & scenery", exact: true })).toHaveValue(
    "9",
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Travel style" })).toBeVisible();
  await page.getByText("Relaxed", { exact: true }).click();
  await page.getByText("Adventurous", { exact: true }).click();
  await page.getByText("Local life & hidden gems", { exact: true }).click();
  await page.getByText("Late mornings", { exact: true }).click();
  await page.getByText("Spontaneous exploring", { exact: true }).click();
  await page.locator("#styleNotes").fill("Time for a long lunch, please.");
  await noOverflow(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Practical preferences" })).toBeVisible();
  await page.getByText("Premium", { exact: true }).click();
  await page.getByText("Resorts", { exact: true }).click();
  await page.locator("#dailyTravelTime").selectOption("2to3");
  await page.locator("#walking").selectOption("extensive");
  await page.locator("#visitedPlaces").fill("Tokyo");
  await page.locator("#avoidActivities").fill("Very crowded attractions");
  await page.locator("#additionalInstructions").fill("Vegetarian meals");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  for (const name of [
    "Relaxed",
    "Adventurous",
    "Local life & hidden gems",
    "Late mornings",
    "Spontaneous exploring",
  ])
    await expect(page.getByRole("radio", { name, exact: true })).toBeChecked();
  await expect(page.locator("#styleNotes")).toHaveValue("Time for a long lunch, please.");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Premium", exact: true })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Resorts", exact: true })).toBeChecked();
  await expect(page.locator("#dailyTravelTime")).toHaveValue("2to3");
  await expect(page.locator("#walking")).toHaveValue("extensive");
  await expect(page.locator("#visitedPlaces")).toHaveValue("Tokyo");
  await expect(page.locator("#avoidActivities")).toHaveValue("Very crowded attractions");
  await expect(page.locator("#additionalInstructions")).toHaveValue("Vegetarian meals");
  await noOverflow(page);
  await page.getByRole("button", { name: "Review my profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  for (const name of ["Trip details", "Travel interests", "Travel style", "Practical preferences"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("Time for a long lunch, please.")).toBeVisible();
  await expect(page.getByText("Vegetarian meals")).toBeVisible();
  for (const label of [
    "Relaxed",
    "Adventurous",
    "Late mornings",
    "Premium",
    "Resorts",
    "2–3 hours",
    "Extensive walking is fine",
    "Very crowded attractions",
  ])
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit Trip details", exact: true }).click();
  await page.locator("#startingLocation").fill("Tokyo");
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  await expect(page.getByText("Draft saved on this device")).toBeVisible();
  await expect.poll(() => latestDraft(page).then((draft) => draft?.step)).toBe(4);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-review.png`,
    fullPage: true,
  });
  const submitted = page.waitForRequest(
    (request) => request.url().endsWith("/api/trips") && request.method() === "POST",
  );
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  expect((await submitted).postDataJSON().profile).toEqual({
    ...validProfile(),
    travellers: 3,
    companions: "friends",
    startingLocation: "Tokyo",
    transport: "public",
    interests: {
      nature: 9,
      adventure: 7,
      culture: 4,
      food: 5,
      shopping: 2,
      photography: 9,
      relaxation: 7,
      hiddenGems: 8,
    },
    topInterests: ["nature", "hiddenGems", "food"],
    pace: "relaxed",
    adventureLevel: "adventurous",
    touristPreference: "local",
    dailySchedule: "late",
    freeTime: "spontaneous",
    styleNotes: "Time for a long lunch, please.",
    budget: "premium",
    accommodation: "resorts",
    dailyTravelTime: "2to3",
    walking: "extensive",
    visitedPlaces: "Tokyo",
    avoidActivities: "Very crowded attractions",
    additionalInstructions: "Vegetarian meals",
  });
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "has not been saved to a database",
  );
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save travel profile", exact: true }),
  ).toBeEnabled();
  expect(pageErrors).toEqual([]);
});

test("throttled save retains drafts across refresh, then retries with duplicate prevention", async ({
  page,
}, testInfo) => {
  await page.addInitScript(
    ({ prefix, draft }) => localStorage.setItem(prefix + draft.revision, JSON.stringify(draft)),
    { prefix: DRAFT_PREFIX, draft: unfinishedDraft() },
  );
  await page.route("**/api/trips", (route) =>
    route.fulfill({
      status: 429,
      headers: { "Retry-After": "1" },
      contentType: "application/json",
      body: JSON.stringify({
        message: "Too many save attempts. Please try again in 1 second.",
      }),
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Please try again");
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  expect((await latestDraft(page))?.profile).toEqual(validProfile());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  expect((await latestDraft(page))?.profile).toEqual(validProfile());
  await page.unroute("**/api/trips");
  let requests = 0;
  await page.route("**/api/trips", async (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      profile: validProfile(),
    });
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        profile: confirmedProfile(),
      }),
    });
  });
  await page.getByRole("button", { name: "Save travel profile", exact: true }).dblclick();
  await expect(page.getByRole("button", { name: "Saving profile…", exact: true })).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect(requests).toBe(1);
  await expect(
    page
      .getByText(
        "Your profile is saved in this browser. Clearing site data may delete your saved profile.",
        { exact: true },
      )
      .first(),
  ).toBeVisible();
  expect(await storedDrafts(page)).toEqual([]);
  await noOverflow(page);
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-success.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "Reset answers", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Trip details" })).toBeVisible();
  await expect(page.locator("#startingLocation")).toHaveValue("");
});

for (const dismissal of ["automatic", "manual"] as const) {
  test(`saved trip notification uses the confirmed name and supports ${dismissal} dismissal`, async ({
    page,
  }) => {
    const answers = { ...validProfile(), tripName: "Spring holiday (2)" };
    await page.addInitScript(
      ({ prefix, draft }) => localStorage.setItem(prefix + draft.revision, JSON.stringify(draft)),
      { prefix: DRAFT_PREFIX, draft: unfinishedDraft() },
    );
    await page.route("**/api/trips", (route) =>
      route.fulfill({
        json: { profile: confirmedProfile(answers) },
      }),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
    const notice = page.getByRole("status").filter({ hasText: "Your trip has been saved as" });
    await expect(notice).toHaveText("Your trip has been saved as Spring holiday (2).");
    await expect(notice.locator("em")).toHaveText(answers.tripName);
    expect(await storedDrafts(page)).toEqual([]);
    await noOverflow(page);
    const close = page.getByRole("button", { name: "Dismiss saved trip notification" });
    if (dismissal === "manual") await close.click();
    await expect(close).toBeHidden({ timeout: 7_000 });
  });
}

test("responsive layouts, keyboard controls and explanatory dialog", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Widths are covered once across projects.");
  await start(page);
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await noOverflow(page);
    await page.screenshot({ path: `test-results/layout-${width}.png`, fullPage: true });
  }
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to your travel profile" })).toBeFocused();
  await page.getByRole("button", { name: "How it works", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByText("Solo", { exact: true }).click();
  await expect(page.locator("#travellers")).toHaveValue("1");
  await expect(page.getByRole("button", { name: "Fewer travellers" })).toBeDisabled();
});
