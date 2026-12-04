import { test, expect, type Page } from "@playwright/test";
import { profileId, sessionId, userId, validProfile } from "../fixtures";

const SERVICE = "http://127.0.0.1:54329";
const DRAFT = "wayfarers:travel-profile:v1";
async function state(page: Page) {
  return (await page.request.get(`${SERVICE}/__test/state`)).json();
}
async function draft(page: Page, id = profileId) {
  await page.evaluate(({ key, draft }) => localStorage.setItem(key, JSON.stringify(draft)), {
    key: DRAFT,
    draft: { version: 1, profileId: id, sessionId, profile: validProfile(), step: 4 },
  });
  await page.reload();
}
test.beforeEach(async ({ page }) => {
  await page.request.post(`${SERVICE}/__test/reset`);
  await page.goto("/");
  await draft(page);
});

test("first save creates one anonymous user, persists cookies and reuses the owner after reload", async ({
  page,
}) => {
  expect((await state(page)).attempts).toBe(0);
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  await expect(page.getByRole("main").getByText(/Clearing site data or/)).toBeVisible();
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
  await draft(page, userId);
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
    await route.fetch();
    await route.abort("failed");
  });
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("try again");
  expect((await state(page)).forms).toHaveLength(1);
  const first = (await state(page)).forms[0];
  expect(await page.evaluate((key) => localStorage.getItem(key), DRAFT)).not.toBeNull();
  await page.unroute("**/api/trips");
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).forms).toHaveLength(1);
  const retried = (await state(page)).forms[0];
  expect(retried.form_id).not.toBe(first.form_id);
  expect(retried.user_id).toBe(first.user_id);
});

test("editing and saving replaces the Form under the same owner", async ({ page }) => {
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const first = (await state(page)).forms[0];
  await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
  await page.getByText("Premium", { exact: true }).click();
  await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  const { forms } = await state(page);
  expect(forms).toHaveLength(1);
  expect(forms[0]).toMatchObject({ user_id: first.user_id, json: { budget: "premium" } });
  expect(forms[0].form_id).not.toBe(first.form_id);
  expect(forms[0].created_at).not.toBe(first.created_at);
});

test("a failed sign-in preserves the draft and permits retry", async ({ page }) => {
  await page.request.post(`${SERVICE}/__test/failure`, { data: { signup: true } });
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Please try again");
  expect((await state(page)).users).toHaveLength(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), DRAFT)).not.toBeNull();
  await page.request.post(`${SERVICE}/__test/failure`, { data: { signup: false } });
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  expect((await state(page)).users).toHaveLength(1);
});

test("losing auth cookies requires explicit acknowledgement before creating another identity", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your travel profile is ready." })).toBeVisible();
  await page.context().clearCookies({ name: /^sb-/ });
  await draft(page);
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
  const noAuth = await page.request.post("/api/trips", {
    data: { profileId, profile: validProfile(), user_id: userId },
  });
  expect(noAuth.status()).toBe(401);
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
  const denied = await stranger.request.post("http://127.0.0.1:3001/api/trips", {
    data: { profileId, profile: validProfile() },
  });
  expect(denied.status()).toBe(401);
  const otherPage = await stranger.newPage();
  await otherPage.goto("http://127.0.0.1:3001/");
  await draft(otherPage, saved.forms[0].user_id);
  await otherPage.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(
    otherPage.getByRole("heading", { name: "Your travel profile is ready." }),
  ).toBeVisible();
  const before = await state(page);
  const otherSave = await otherPage.request.post("http://127.0.0.1:3001/api/trips", {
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
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
  const response = await isolated.request.post("http://127.0.0.1:3001/api/trips", {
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
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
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
