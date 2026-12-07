import { returnToProfile } from "../support/navigation";
import { test, expect, type Page } from "@playwright/test";
import { profileId, sessionId, userId, validProfile, unfinishedDraft } from "../fixtures";

const SERVICE = "http://127.0.0.1:54329";
import { DRAFT_PREFIX, latestDraft, storedDrafts, seedDraft } from "../support/drafts";
async function state(page: Page) {
  return (await page.request.get(`${SERVICE}/__test/state`)).json();
}
async function draft(page: Page, id = profileId, resume = false) {
  await expect(page.locator(".form-content-fieldset")).toHaveJSProperty("disabled", false);
  const read = await page.request.get("/api/trips");
  const saved = read.ok() ? (await read.json()).profile : null;
  const baseline = saved
    ? { id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
    : null;
  const record = unfinishedDraft(validProfile(), saved?.id ?? null, baseline);
  record.draftId = id;
  await seedDraft(page, record);
  await page.reload();
  if (resume)
    await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  await expect(page.locator(".form-content-fieldset")).toHaveJSProperty("disabled", false);
}
test.beforeEach(async ({ page }) => {
  await page.context().route("**/api/recommendations", (route) =>
    route.fulfill({
      status: 503,
      json: { status: "unavailable", message: "Recommendation generation is tested separately." },
    }),
  );
  await page.request.post(`${SERVICE}/__test/reset`);
  await page.goto("/");
  await draft(page);
});

test("opening with half-filled local answers and no auth session keeps the draft without creating an identity", async ({
  page,
  browser,
}) => {
  const newcomer = await browser.newContext();
  try {
    const record = unfinishedDraft(
      { ...validProfile(), returnDate: "", startingLocation: "My unfinished answer" },
      null,
      null,
      0,
    );
    await newcomer.addInitScript(
      ({ prefix, draft }) => localStorage.setItem(prefix + draft.revision, JSON.stringify(draft)),
      { prefix: DRAFT_PREFIX, draft: record },
    );
    const tab = await newcomer.newPage();
    await tab.goto(new URL("/", page.url()).href);
    await expect(tab.locator("#startingLocation")).toBeEnabled();
    await expect(tab.locator("#startingLocation")).toHaveValue("My unfinished answer");
    await expect(tab.locator("#returnDate")).toHaveValue("");
    await expect(tab.getByRole("main").getByRole("alert")).toHaveCount(0);
    const first = await state(page);
    expect(first.attempts).toBe(0);
    expect(first.users).toHaveLength(0);
    expect(first.forms).toHaveLength(0);
    await tab.reload();
    await expect(tab.locator("#startingLocation")).toBeEnabled();
    await expect(tab.locator("#startingLocation")).toHaveValue("My unfinished answer");
    expect((await state(page)).attempts).toBe(0);
  } finally {
    await newcomer.close();
  }
});

test("returning without unfinished answers restores the complete Form and saves edits under the same owner", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const answers = {
    ...validProfile(),
    departureDate: "2028-02-29",
    returnDate: "2028-03-09",
    interests: {
      nature: 0,
      adventure: 1,
      culture: 2,
      food: 3,
      shopping: 4,
      photography: 5,
      relaxation: 9,
      hiddenGems: 10,
    },
    topInterests: ["hiddenGems", "shopping", "adventure"],
    styleNotes: "Quiet mornings",
    visitedPlaces: "Nara",
    avoidActivities: "Queues",
    additionalInstructions: "Window seats",
  };
  const saved = await page.request.post("/api/trips", { data: { profile: answers } });
  expect(saved.status()).toBe(200);
  const canonical = (await saved.json()).profile;
  expect(await storedDrafts(page)).toEqual([]);
  const loaded = page.waitForResponse(
    (response) => response.url().endsWith("/api/trips") && response.request().method() === "GET",
  );
  await page.reload();
  const response = await loaded;
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toEqual({ profile: canonical });
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  await page.getByRole("button", { name: "Step 1: Trip", exact: true }).click();
  for (const name of ["Step 2: Interests", "Step 3: Style", "Step 4: Preferences"])
    await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Step 4: Preferences", exact: true }).click();
  await page.getByRole("button", { name: "Review my profile", exact: true }).click();
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await expect(page.locator("#visitedPlaces")).toHaveValue(answers.visitedPlaces);
  await expect(page.locator("#avoidActivities")).toHaveValue(answers.avoidActivities);
  await page.locator("#additionalInstructions").fill("Keep my edits");
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const after = await state(page);
  expect(after.attempts).toBe(1);
  expect(after.forms).toHaveLength(1);
  expect(after.forms[0].user_id).toBe(canonical.id);
  expect(after.forms[0].json).toEqual({ ...answers, additionalInstructions: "Keep my edits" });
});

for (const source of ["draft", "saved"] as const) {
  test(`an explicit ${source} choice preserves both versions until selection`, async ({ page }) => {
    await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
    await returnToProfile(page);
    await expect(
      page.getByRole("heading", { name: "Your travel profile is ready." }),
    ).toBeVisible();
    const before = await state(page);
    const saved = (await (await page.request.get("/api/trips")).json()).profile;
    await seedDraft(
      page,
      unfinishedDraft(
        { ...validProfile(), startingLocation: "Unfinished local answer", returnDate: "" },
        saved.id,
        { id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt },
        0,
        3,
      ),
    );
    const untouchedDraft = await latestDraft(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
    await expect(page.locator("#startingLocation")).toBeDisabled();
    await expect(page.locator("#startingLocation")).toHaveValue("Unfinished local answer");
    expect(await latestDraft(page)).toEqual(untouchedDraft);
    expect((await state(page)).forms).toEqual(before.forms);
    expect((await state(page)).attempts).toBe(1);
    // Refreshing before deciding must preserve the original draft and offer the choice again.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
    expect(await latestDraft(page)).toEqual(untouchedDraft);
    if (source === "draft") {
      await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
      await expect(page.locator("#startingLocation")).toBeEnabled();
      await expect(page.locator("#startingLocation")).toHaveValue("Unfinished local answer");
      await expect(page.locator("#returnDate")).toHaveValue("");
      await expect(
        page.getByRole("button", { name: "Step 4: Preferences", exact: true }),
      ).toBeEnabled();
      expect(await latestDraft(page)).not.toBeNull();
    } else {
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({ path: "test-results/saved-versus-draft-choice.png", fullPage: true });
      await page.getByRole("button", { name: "Load saved version", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
      expect(await storedDrafts(page)).toEqual([]);
      await page.getByRole("button", { name: "Step 1: Trip", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Step 4: Preferences", exact: true }),
      ).toBeEnabled();
      await page.reload();
      await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toHaveCount(
        0,
      );
    }
    expect((await state(page)).forms).toEqual(before.forms);
    expect((await state(page)).attempts).toBe(1);
  });
}

test("a reset draft still requires a choice even when all local answers are defaults", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const before = await state(page);
  await page.getByRole("button", { name: "Reset answers", exact: true }).click();
  await expect.poll(async () => (await latestDraft(page))?.profile.startingLocation).toBe("");
  expect(await latestDraft(page)).toMatchObject({ step: 0, furthestStep: 0 });
  for (const name of ["Step 2: Interests", "Step 3: Style", "Step 4: Preferences"])
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  await expect(page.locator("#startingLocation")).toBeEnabled();
  await expect(page.locator("#startingLocation")).toHaveValue("");
  for (const name of ["Step 2: Interests", "Step 3: Style", "Step 4: Preferences"])
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  expect(await latestDraft(page)).toMatchObject({ step: 0, furthestStep: 0 });
  expect((await state(page)).forms).toEqual(before.forms);
});

test("failed retrieval retries without changing identity or saved answers", async ({ page }) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const before = await state(page);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: true } });
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("couldn’t load", {
    timeout: 15_000,
  });
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: false } });
  await page.getByRole("button", { name: "Retry opening profile" }).click();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  expect((await state(page)).forms).toEqual(before.forms);
  expect((await state(page)).attempts).toBe(1);
});

test("a slow retrieval finishes before editing is enabled", async ({ page }) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/trips", async (route) => {
    if (route.request().method() === "GET") await gate;
    await route.continue();
  });
  try {
    await page.reload();
    await expect(page.getByText("Opening your travel profile…")).toBeVisible();
    await expect(page.locator("#startingLocation")).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
});

test("opening only checks; first Save creates one identity and reload reuses it", async ({
  page,
}) => {
  expect((await state(page)).attempts).toBe(0);
  expect((await state(page)).users).toHaveLength(0);
  expect((await state(page)).forms).toHaveLength(0);
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  await expect(
    page
      .getByRole("main")
      .getByText(
        "Your profile is saved in this browser. Clearing site data may delete your saved profile.",
        { exact: true },
      ),
  ).toBeVisible();
  const first = await state(page);
  expect(first.users).toHaveLength(1);
  expect(first.forms[0].user_id).toBe(first.users[0].id);
  expect(first.forms[0].session_id).toBeUndefined();
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name.startsWith("sb-") && cookie.expires > Date.now() / 1000,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Reset answers", exact: true }).click();
  // Force expiry so returning through Proxy must refresh the cookie session.
  const authCookie = (await page.context().cookies()).find((cookie) =>
    cookie.name.endsWith("-auth-token"),
  )!;
  const expiredSession = JSON.parse(Buffer.from(authCookie.value.slice(7), "base64url").toString());
  expiredSession.expires_at = 1;
  await page.context().addCookies([
    {
      ...authCookie,
      value: "base64-" + Buffer.from(JSON.stringify(expiredSession)).toString("base64url"),
    },
  ]);
  await draft(page, userId, true);
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const second = await state(page);
  expect(second.attempts).toBe(1);
  expect(second.refreshes).toBeGreaterThan(0);
  expect(second.forms).toHaveLength(1);
  expect(second.forms[0].user_id).toBe(first.users[0].id);
  expect(second.forms[0].form_id).not.toBe(first.forms[0].form_id);
  expect(second.forms[0].created_at).not.toBe(first.forms[0].created_at);
  await expect(
    page.getByText(`Profile reference: ${first.users[0].id}`, { exact: true }),
  ).toBeVisible();
});

test("an interrupted save can be retried without creating another profile", async ({ page }) => {
  await page.route("**/api/trips", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort("failed");
  });
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("try again");
  expect((await state(page)).forms).toHaveLength(1);
  const first = (await state(page)).forms[0];
  expect(await latestDraft(page)).not.toBeNull();
  await page.unroute("**/api/trips");
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).forms).toHaveLength(1);
  const retried = (await state(page)).forms[0];
  expect(retried.form_id).not.toBe(first.form_id);
  expect(retried.user_id).toBe(first.user_id);
});

test("editing and saving replaces the Form under the same owner", async ({ page }) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const first = (await state(page)).forms[0];
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await page.getByText("Premium", { exact: true }).click();
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const { forms } = await state(page);
  expect(forms).toHaveLength(1);
  expect(forms[0]).toMatchObject({ user_id: first.user_id, json: { budget: "premium" } });
  expect(forms[0].form_id).not.toBe(first.form_id);
  expect(forms[0].created_at).not.toBe(first.created_at);
});

test("a failed sign-in preserves the draft and permits retry", async ({ page }) => {
  await page.request.post(`${SERVICE}/__test/failure`, { data: { signup: true } });
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Please try again");
  expect((await state(page)).users).toHaveLength(0);
  expect(await latestDraft(page)).not.toBeNull();
  await page.request.post(`${SERVICE}/__test/failure`, { data: { signup: false } });
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).users).toHaveLength(1);
});

test("losing auth cookies requires explicit acknowledgement before creating another identity", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  await page.context().clearCookies({ name: /^sb-/ });
  // The recorded session was available; a later rejection must not create a user.
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("previous browser session");
  expect((await state(page)).attempts).toBe(1);
  await draft(page);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("previous browser session");
  expect((await state(page)).users).toHaveLength(1);
  await page.getByRole("button", { name: "Start a new session and save this draft" }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const saved = await state(page);
  expect(saved.users).toHaveLength(2);
  expect(saved.forms).toHaveLength(2);
  expect(saved.forms[1].user_id).not.toBe(saved.forms[0].user_id);
});

test("the API verifies cookie JWTs and updates only the current owner despite forged IDs", async ({
  page,
  browser,
}) => {
  const noSession = await browser.newContext();
  const noAuth = await noSession.request.post(new URL("/api/trips", page.url()).href, {
    data: { profileId, profile: validProfile(), user_id: userId },
  });
  expect(noAuth.status()).toBe(401);
  await noSession.close();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const forged = await page.request.post("/api/trips", {
    data: { profileId: userId, profile: validProfile(), user_id: sessionId, sessionId },
  });
  expect(forged.status()).toBe(200);
  const saved = await state(page);
  expect(saved.forms).toHaveLength(1);
  expect(saved.forms[0].user_id).toBe(saved.users[0].id);
  expect((await forged.json()).profile.id).toBe(saved.forms[0].user_id);
  const update = await page.request.post("/api/trips", {
    data: { profileId, profile: { ...validProfile(), budget: "luxury" } },
  });
  expect(update.status()).toBe(200);
  expect((await state(page)).forms[0].json.budget).toBe("luxury");
  const stranger = await browser.newContext();
  const denied = await stranger.request.post(new URL("/api/trips", page.url()).href, {
    data: { profileId, profile: validProfile() },
  });
  expect(denied.status()).toBe(401);
  const otherPage = await stranger.newPage();
  await otherPage.goto(new URL("/", page.url()).href);
  await draft(otherPage, saved.forms[0].user_id);
  await otherPage.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(otherPage);
  await expect(
    otherPage.getByRole("heading", { name: "Your travel profile is ready." }),
  ).toBeVisible();
  const before = await state(page);
  const otherSave = await otherPage.request.post(new URL("/api/trips", page.url()).href, {
    data: {
      profileId: saved.forms[0].user_id,
      user_id: saved.forms[0].user_id,
      form_id: saved.forms[0].form_id,
      profile: { ...validProfile(), budget: "premium" },
    },
  });
  expect(otherSave.status()).toBe(200);
  expect((await otherSave.json()).profile.id).toBe(before.users[1].id);
  const after = await state(page);
  expect(after.forms).toHaveLength(2);
  const ownRead = await otherPage.request.get(
    `/api/trips?user_id=${saved.forms[0].user_id}&profileId=${saved.forms[0].user_id}`,
  );
  expect(ownRead.status()).toBe(200);
  expect((await ownRead.json()).profile.id).toBe(before.users[1].id);
  expect(
    after.forms.find((form: { user_id: string }) => form.user_id === saved.forms[0].user_id),
  ).toEqual(
    before.forms.find((form: { user_id: string }) => form.user_id === saved.forms[0].user_id),
  );
  await stranger.close();
});

test("leaked row identifiers and answers cannot authenticate or refresh a session", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const before = await state(page);
  const leaked = before.forms[0];
  for (const credential of [undefined, leaked.user_id, leaked.form_id, "invalid.jwt.token"]) {
    const response = await page.request.post(`${SERVICE}/rest/v1/rpc/insert_or_update_form`, {
      headers: credential ? { authorization: `Bearer ${credential}` } : {},
      data: { p_json: leaked.json, user_id: leaked.user_id, form_id: leaked.form_id },
    });
    expect(response.status()).toBe(401);
  }
  const refresh = await page.request.post(`${SERVICE}/auth/v1/token?grant_type=refresh_token`, {
    data: { refresh_token: leaked.user_id },
  });
  expect(refresh.status()).toBe(400);
  expect((await state(page)).forms).toEqual(before.forms);
});

test("a signed but expired access token cannot reach storage", async ({ page, browser }) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const before = await state(page);
  const cookie = (await page.context().cookies()).find((value) =>
    value.name.endsWith("-auth-token"),
  )!;
  const valid = JSON.parse(Buffer.from(cookie.value.slice(7), "base64url").toString());
  const expiredResponse = await page.request.post(`${SERVICE}/__test/expired-session`, {
    headers: { authorization: `Bearer ${valid.access_token}` },
  });
  expect(expiredResponse.status()).toBe(200);
  const expired = await expiredResponse.json();
  // The untrusted cookie claims it is fresh; getClaims must inspect signed exp.
  const encoded =
    "base64-" +
    Buffer.from(
      JSON.stringify({ ...expired, expires_at: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString("base64url");
  const isolated = await browser.newContext();
  const response = await isolated.request.post(new URL("/api/trips", page.url()).href, {
    headers: { cookie: `${cookie.name}=${encoded}` },
    data: { profile: validProfile() },
  });
  expect(response.status()).toBe(401);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const direct = await isolated.request.post(`${SERVICE}/rest/v1/rpc/insert_or_update_form`, {
    headers: { authorization: `Bearer ${expired.access_token}` },
    data: { p_json: validProfile() },
  });
  expect(direct.status()).toBe(401);
  expect((await state(page)).forms).toEqual(before.forms);
  await isolated.close();
});

test("a tampered cookie JWT cannot establish another user's identity", async ({ page }) => {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const cookie = (await page.context().cookies()).find((value) =>
    value.name.endsWith("-auth-token"),
  )!;
  const session = JSON.parse(Buffer.from(cookie.value.slice(7), "base64url").toString());
  const parts = session.access_token.split(".");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  payload.sub = userId;
  parts[1] = Buffer.from(JSON.stringify(payload)).toString("base64url");
  session.access_token = parts.join(".");
  const forgedCookie = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  const response = await page.request.post("/api/trips", {
    headers: { cookie: `${cookie.name}=${forgedCookie}` },
    data: { profileId: userId, profile: validProfile() },
  });
  expect(response.status()).toBe(401);
  expect((await state(page)).forms).toHaveLength(1);
});

async function saveFirst(page: Page) {
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  return (await (await page.request.get("/api/trips")).json()).profile;
}

test("legacy v1 answers require confirmation and migrate without trusting their IDs", async ({
  page,
}) => {
  await page.evaluate(
    (prefix) =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .forEach((key) => localStorage.removeItem(key)),
    DRAFT_PREFIX,
  );
  const legacy = { version: 1, profileId: userId, sessionId, profile: validProfile(), step: 4 };
  const raw = JSON.stringify(legacy);
  await page.evaluate((raw) => localStorage.setItem("wayfarers:travel-profile:v1", raw), raw);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
  await expect(page.getByText(/older draft has no verified owner/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("wayfarers:travel-profile:v1"))).toBe(raw);
  expect((await state(page)).users).toHaveLength(0);
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  const migrated = await latestDraft(page);
  expect(migrated?.version).toBe(2);
  expect(migrated?.ownerId).toBeNull();
  expect(migrated?.profile).toEqual(validProfile());
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toHaveCount(0);
  const saved = await saveFirst(page);
  expect(saved.id).not.toBe(userId);
  expect(saved.answers).toEqual(validProfile());
  expect(await storedDrafts(page)).toEqual([]);
});

test("another owner's draft is kept separately and never applied to the current user", async ({
  page,
}) => {
  const saved = await saveFirst(page);
  const other = unfinishedDraft(
    { ...validProfile(), additionalInstructions: "Other owner's private draft" },
    sessionId,
    { id: sessionId, createdAt: saved.createdAt, updatedAt: saved.updatedAt },
  );
  await seedDraft(page, other);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
  await expect(page.getByText(/another identity are kept/)).toBeVisible();
  await expect(page.getByText("Other owner's private draft", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toHaveCount(0);
  expect((await storedDrafts(page)).find((entry) => entry.revision === other.revision)).toEqual(
    other,
  );
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).forms[0].json).toEqual(saved.answers);
  expect((await storedDrafts(page)).find((entry) => entry.revision === other.revision)).toEqual(
    other,
  );
});

test("a changed database baseline warns and blocks Save until the older draft is explicitly resumed", async ({
  page,
}) => {
  const saved = await saveFirst(page);
  const baseline = { id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt };
  await seedDraft(
    page,
    unfinishedDraft(
      { ...validProfile(), additionalInstructions: "Older local edits" },
      saved.id,
      baseline,
    ),
  );
  const remote = await page.request.post("/api/trips", {
    data: { profile: { ...validProfile(), additionalInstructions: "Newer saved version" } },
  });
  const current = (await remote.json()).profile;
  await page.reload();
  await expect(page.getByText(/saved version changed since this draft began/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeDisabled();
  expect((await state(page)).forms[0].json.additionalInstructions).toBe("Newer saved version");
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeEnabled();
  expect((await latestDraft(page))?.baseline?.updatedAt).toBe(current.updatedAt);
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).forms[0].json.additionalInstructions).toBe("Older local edits");
});

test("a failed first write leaves a draft attached to the verified identity for refresh and retry", async ({
  page,
}) => {
  await page.route("**/api/trips", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ message: "Simulated failed write" }),
        })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Simulated failed write");
  const owner = (await state(page)).users[0].id;
  expect((await state(page)).forms).toHaveLength(0);
  expect((await latestDraft(page))?.ownerId).toBe(owner);
  await page.unroute("**/api/trips");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).attempts).toBe(1);
  expect((await state(page)).forms[0].user_id).toBe(owner);
});

test("an older Save response cannot erase newer edits from another tab", async ({ page }) => {
  await saveFirst(page);
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await page.locator("#additionalInstructions").fill("Submitted from first tab");
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  let release!: () => void;
  let serverDone!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const savedOnServer = new Promise<void>((resolve) => {
    serverDone = resolve;
  });
  await page.route("**/api/trips", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    serverDone();
    await gate;
    await route.fulfill({ response });
  });
  const second = await page.context().newPage();
  try {
    await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
    await savedOnServer;
    await second.goto(new URL("/", page.url()).href);
    await second.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
    await second.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
    await second.locator("#additionalInstructions").fill("Newer edits from second tab");
    await expect
      .poll(async () => (await latestDraft(second))?.profile.additionalInstructions)
      .toBe("Newer edits from second tab");
    const newer = await latestDraft(second);
    release();
    await expect(
      page.getByRole("heading", { name: "Your travel profile is ready." }),
    ).toBeVisible();
    expect(
      (await storedDrafts(second)).find((entry) => entry.revision === newer!.revision),
    ).toEqual(newer);
    expect((await state(page)).forms[0].json.additionalInstructions).toBe(
      "Submitted from first tab",
    );
    await second.reload();
    await expect(
      second.getByRole("heading", { name: "Choose which answers to use" }),
    ).toBeVisible();
    await second.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
    await expect(second.locator("#additionalInstructions")).toHaveValue(
      "Newer edits from second tab",
    );
  } finally {
    release();
    await second.close();
  }
});

test("corrupt records are reported without discarding valid drafts, and blocked writes keep in-memory edits", async ({
  page,
}) => {
  await page.evaluate(
    (prefix) => localStorage.setItem(prefix + "corrupt", "{broken"),
    DRAFT_PREFIX,
  );
  await page.reload();
  await expect(page.getByText(/unreadable draft was kept/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeEnabled();
  await saveFirst(page);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Blocked storage", "SecurityError");
    };
  });
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await page.locator("#additionalInstructions").fill("Memory-only changes");
  await expect(page.getByText(/Browser storage is unavailable/)).toBeVisible();
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  await page.route("**/api/trips", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary save failure" }),
        })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Temporary save failure");
  await expect(page.getByText("Memory-only changes", { exact: true })).toBeVisible();
  await page.unroute("**/api/trips");
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).forms[0].json.additionalInstructions).toBe("Memory-only changes");
});

test("a legacy draft stays protected when the saved profile cannot be loaded", async ({ page }) => {
  await saveFirst(page);
  const raw = JSON.stringify({
    version: 1,
    profileId: sessionId,
    sessionId,
    profile: validProfile(),
    step: 4,
  });
  await page.evaluate((raw) => localStorage.setItem("wayfarers:travel-profile:v1", raw), raw);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: true } });
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#startingLocation")).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("wayfarers:travel-profile:v1"))).toBe(raw);
  expect(
    await page.evaluate(() => localStorage.getItem("wayfarers:travel-profile:v1:migrated")),
  ).toBeNull();
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: false } });
  await page.getByRole("button", { name: "Retry opening profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
  await page.getByRole("button", { name: "Load saved version", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
});

test("Auth rejecting an old identity preserves its owned edits until explicit recovery", async ({
  page,
}) => {
  const original = await saveFirst(page);
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await page.locator("#additionalInstructions").fill("Retained owned edits after identity loss");
  await expect
    .poll(async () => (await latestDraft(page))?.profile.additionalInstructions)
    .toBe("Retained owned edits after identity loss");
  await page.request.post(`${SERVICE}/__test/failure`, { data: { user: true } });
  await page.reload();
  await expect(page.locator("#additionalInstructions")).toHaveValue(
    "Retained owned edits after identity loss",
  );
  await page.getByRole("button", { name: "Review my profile", exact: true }).click();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("previous browser session");
  expect((await state(page)).attempts).toBe(1);
  expect((await latestDraft(page))?.ownerId).toBe(original.id);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { user: false } });
  await page
    .getByRole("button", { name: "Start a new session and save this draft", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const after = await state(page);
  expect(after.attempts).toBe(2);
  expect(
    after.forms.find((form: { user_id: string }) => form.user_id === original.id).json,
  ).toEqual(original.answers);
  expect(
    after.forms.find((form: { user_id: string }) => form.user_id !== original.id).json
      .additionalInstructions,
  ).toBe("Retained owned edits after identity loss");
});

test("a failed lookup after first sign-in keeps its owner and requires retry before Save", async ({
  page,
}) => {
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: true } });
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Retry opening profile", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const owner = (await state(page)).users[0].id;
  expect((await latestDraft(page))?.ownerId).toBe(owner);
  expect((await state(page)).forms).toHaveLength(0);
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  expect((await state(page)).attempts).toBe(1);
  expect((await state(page)).forms).toHaveLength(0);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { read: false } });
  const readBack = page.waitForResponse(
    (response) => response.url().endsWith("/api/trips") && response.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Retry opening profile", exact: true }).click();
  expect((await readBack).status()).toBe(200);
  await expect(
    page.getByRole("button", { name: "Save & discover places", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
  await returnToProfile(page);
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).attempts).toBe(1);
  expect((await state(page)).forms[0].user_id).toBe(owner);
});
