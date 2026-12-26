import { expect, test, type Page } from "@playwright/test";
import type { SavedProfile } from "../../src/modules/travel-profile/contract";
import { unfinishedDraft } from "../fixtures";
import { DRAFT_PREFIX, storedDrafts } from "../support/drafts";
import { createSavedOwner as owner } from "../support/owners";
import { unavailableGeneration } from "../support/recommendations";

const SERVICE = "http://127.0.0.1:54329";
const EDITOR = "/?edit=preferences";
const newestId = "d903485c-8e85-4ffb-9acf-10db6f5dc5f1";
const olderId = "a903485c-8e85-4ffb-9acf-10db6f5dc5f1";
type Recommendation = {
  id: string;
  user_id: string;
  trip_name: string;
  created_at: string;
  last_accessed_at: string;
};
type FixtureState = {
  attempts: number;
  users: unknown[];
  forms: unknown[];
  recommendations: Recommendation[];
  rpcCalls: { name: string; params: Record<string, unknown> }[];
};
async function state(page: Page): Promise<FixtureState> {
  return (await page.request.get(`${SERVICE}/__test/state`)).json();
}
async function completed(page: Page, userId: string) {
  await page.request.post(`${SERVICE}/__test/recommendations`, {
    data: {
      recommendations: [
        {
          id: olderId,
          user_id: userId,
          trip_name: "Older, viewed recently",
          created_at: "2026-12-10T12:00:00Z",
          last_accessed_at: "2026-12-14T12:00:00Z",
        },
        {
          id: newestId,
          user_id: userId,
          trip_name: "Newest created",
          created_at: "2026-12-13T12:00:00Z",
          last_accessed_at: "2026-12-13T12:00:00Z",
        },
      ],
    },
  });
}
async function seed(page: Page, draft: ReturnType<typeof unfinishedDraft>, lost = false) {
  await page.addInitScript(
    ({ prefix, draft, lost }) => {
      if (sessionStorage.getItem("entry-draft-seeded")) return;
      sessionStorage.setItem("entry-draft-seeded", "1");
      localStorage.setItem(prefix + draft.revision, JSON.stringify(draft));
      if (lost) localStorage.setItem("wayfarers:auth-used", "1");
    },
    { prefix: DRAFT_PREFIX, draft, lost },
  );
}
function draftFor(profile: SavedProfile, tripName = profile.answers.tripName) {
  const { id, createdAt, updatedAt } = profile;
  return unfinishedDraft({ ...profile.answers, tripName }, id, { id, createdAt, updatedAt });
}
async function inspectionOnly(page: Page) {
  const before = await state(page);
  const requests: { path: string; page: string }[] = [];
  page.on("request", (request) =>
    requests.push({
      path: new URL(request.url()).pathname,
      page: new URL(request.frame().url()).pathname,
    }),
  );
  return async () => {
    const after = await state(page);
    expect(after.attempts).toBe(before.attempts);
    expect(after.users).toEqual(before.users);
    expect(after.forms).toEqual(before.forms);
    // Entry probes never touch LRU; a subsequent dashboard content read may do so.
    expect(after.recommendations.map((row) => ({ ...row, last_accessed_at: undefined }))).toEqual(
      before.recommendations.map((row) => ({ ...row, last_accessed_at: undefined })),
    );
    const calls = after.rpcCalls.slice(before.rpcCalls.length);
    expect(
      calls.every(({ name }) =>
        ["read_my_latest_recommendation", "load_my_form", "resolve_my_recommendation"].includes(
          name,
        ),
      ),
    ).toBe(true);
    for (const call of calls.filter(({ name }) => name === "read_my_latest_recommendation"))
      expect(call.params).toEqual({ p_load_content: expect.any(Boolean) });
    expect(
      calls.filter(
        ({ name, params }) => name === "read_my_latest_recommendation" && params.p_load_content,
      ).length,
    ).toBeLessThanOrEqual(
      requests.filter(({ path }) => path === "/api/recommendations/latest/content").length,
    );
    expect(
      requests.filter(
        ({ path, page }) =>
          (path === "/api/recommendations/generate" && page !== "/recommendations") ||
          (path === "/api/recommendations/latest/content" && page !== "/recommendations") ||
          (path === "/api/recommendations/resolve" && page !== "/recommendations"),
      ),
    ).toEqual([]);
  };
}

test.beforeEach(async ({ page }) => {
  await page.request.post(`${SERVICE}/__test/reset`);
  await unavailableGeneration(page);
});

test("ordinary entry uses newest-created metadata and leaves completed sets and drafts untouched", async ({
  page,
}) => {
  const profile = await owner(page);
  await completed(page, profile.id);
  const draft = draftFor(profile, "Unsaved trip");
  await seed(page, draft);
  const verify = await inspectionOnly(page);
  const before = await state(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/recommendations/latest/content", async (route) => {
    await gate;
    await route.continue();
  });
  const probe = page.waitForResponse("**/api/recommendations/latest");
  try {
    await page.goto("/");
    await expect(page).toHaveURL(/\/recommendations$/);
    expect((await (await probe).json()).recommendation.id).toBe(newestId);
    expect((await probe).headers()["cache-control"]).toContain("no-store");
    expect(await storedDrafts(page)).toEqual([draft]);
    await verify();
    expect((await state(page)).recommendations).toEqual(before.recommendations);
  } finally {
    release();
  }
  await expect(
    page.getByRole("region", { name: "Saved recommendation collection", exact: true }),
  ).toContainText("Newest created");
});

test("a visitor without a session stays on the editable survey without inspecting recommendations", async ({
  page,
}) => {
  const verify = await inspectionOnly(page);
  await page.goto("/");
  await expect(page.locator("#tripName")).toBeEnabled();
  await expect(page).toHaveURL(/\/$/);
  expect((await state(page)).rpcCalls).toEqual([]);
  await verify();
});

test("a verified owner without completed sets keeps the saved survey", async ({ page }) => {
  await owner(page);
  const verify = await inspectionOnly(page);
  const probe = page.waitForResponse("**/api/recommendations/latest");
  await page.goto("/");
  expect(await (await probe).json()).toEqual({ recommendation: null });
  await expect(page.getByRole("heading", { name: "Review your trip", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await verify();
});

for (const navigation of ["brand", "preferences", "recovery"] as const) {
  test(`dashboard ${navigation} navigation explicitly opens preferences without probing again`, async ({
    page,
  }) => {
    const profile = await owner(page);
    await completed(page, profile.id);
    if (navigation === "recovery")
      await page.route("**/api/trips", (route) =>
        route.fulfill({ status: 401, json: { code: "AUTH_REQUIRED" } }),
      );
    const verify = await inspectionOnly(page);
    await page.goto("/recommendations");
    const link =
      navigation === "brand"
        ? page.getByRole("link", { name: "Wayfarers trip preferences", exact: true })
        : (navigation === "recovery"
            ? page.getByRole("main")
            : page.getByRole("complementary", { name: "Explore places" })
          ).getByRole("link", { name: "Trip preferences", exact: true });
    await expect(link).toHaveAttribute("href", EDITOR);
    const readsBeforeEditing = (await state(page)).rpcCalls.filter(
      ({ name }) => name === "read_my_latest_recommendation",
    );
    if (navigation === "recovery") await page.unroute("**/api/trips");
    await link.click();
    await expect(page).toHaveURL(/\/\?edit=preferences$/);
    await expect(
      page.getByRole("heading", { name: "Review your trip", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Review your trip", exact: true }),
    ).toBeVisible();
    expect(
      (await state(page)).rpcCalls.filter(({ name }) => name === "read_my_latest_recommendation"),
    ).toEqual(readsBeforeEditing);
    await verify();
  });
}

test("explicit editing keeps the draft/saved choice and resumes the unsaved answers", async ({
  page,
}) => {
  const profile = await owner(page);
  await completed(page, profile.id);
  const draft = draftFor(profile, "Keep these unsaved answers");
  await seed(page, draft);
  const verify = await inspectionOnly(page);
  await page.goto(EDITOR);
  await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
  expect(await storedDrafts(page)).toEqual([draft]);
  await expect(page.getByRole("button", { name: "Load saved version", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
  await page.getByRole("button", { name: "Edit Trip details", exact: true }).click();
  await expect(page.locator("#tripName")).toHaveValue(draft.profile.tripName);
  await verify();
});

test("a lost identity preserves owned drafts and requires explicit session recovery", async ({
  page,
}) => {
  const profile = await owner(page);
  await completed(page, profile.id);
  const draft = draftFor(profile);
  await seed(page, draft, true);
  await page.context().clearCookies();
  const verify = await inspectionOnly(page);
  await page.goto("/");
  await expect(
    page.getByRole("status").filter({ hasText: "previous browser session" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save travel profile", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start a new session and save this draft", exact: true }),
  ).toBeVisible();
  expect((await storedDrafts(page))[0].ownerId).toBe(profile.id);
  await expect(page).toHaveURL(/\/$/);
  await verify();
});

test("temporary identity verification failures stay blocked until a successful retry", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const profile = await owner(page);
  await completed(page, profile.id);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { userUnavailable: true } });
  const verify = await inspectionOnly(page);
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "verify your browser identity",
    {
      timeout: 20_000,
    },
  );
  await expect(page.locator("#tripName")).toBeDisabled();
  await expect(page).toHaveURL(/\/$/);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { userUnavailable: false } });
  await page.getByRole("button", { name: "Retry opening profile", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await verify();
});

test("storage failure remains an error until retry finds retained recommendations", async ({
  page,
}) => {
  const profile = await owner(page);
  await completed(page, profile.id);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { recommendations: true } });
  const verify = await inspectionOnly(page);
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "check your saved recommendations",
  );
  await expect(page.locator("#tripName")).toBeDisabled();
  const calls = (await state(page)).rpcCalls.length;
  await page.locator("h1").click();
  expect((await state(page)).rpcCalls).toHaveLength(calls);
  await page.request.post(`${SERVICE}/__test/failure`, { data: { recommendations: false } });
  await page.getByRole("button", { name: "Retry opening profile", exact: true }).click();
  await expect(page).toHaveURL(/\/recommendations$/);
  await verify();
});

for (const failure of ["network", "invalid response", "lost session"] as const) {
  test(`a ${failure} metadata lookup is never treated as empty history`, async ({ page }) => {
    const profile = await owner(page);
    await completed(page, profile.id);
    const draft = draftFor(profile);
    await seed(page, draft);
    await page.route("**/api/recommendations/latest", (route) => {
      if (failure === "network") return route.abort();
      return route.fulfill(
        failure === "lost session"
          ? { status: 401, json: { code: "AUTH_REQUIRED" } }
          : { json: {} },
      );
    });
    const verify = await inspectionOnly(page);
    await page.goto("/");
    if (failure === "lost session") {
      await expect(
        page.getByRole("status").filter({ hasText: "previous browser session" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Review your trip", exact: true }),
      ).toBeVisible();
    } else {
      await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
      await expect(page.locator("#tripName")).toBeDisabled();
    }
    if (failure === "lost session")
      expect(await storedDrafts(page)).toMatchObject([
        { ownerId: profile.id, profile: draft.profile },
      ]);
    else expect(await storedDrafts(page)).toEqual([draft]);
    await expect(page).toHaveURL(/\/$/);
    await page.unroute("**/api/recommendations/latest");
    await page.getByRole("button", { name: "Retry opening profile", exact: true }).click();
    await expect(page).toHaveURL(/\/recommendations$/);
    await verify();
  });
}

test("an unresolved entry probe keeps editing disabled until metadata arrives", async ({
  page,
}) => {
  const profile = await owner(page);
  await completed(page, profile.id);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/recommendations/latest", async (route) => {
    await gate;
    await route.continue();
  });
  const verify = await inspectionOnly(page);
  const requested = page.waitForRequest("**/api/recommendations/latest");
  try {
    await page.goto("/");
    await requested;
    await expect(page.locator("#tripName")).toBeDisabled();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    release();
  }
  await expect(page).toHaveURL(/\/recommendations$/);
  await verify();
});
