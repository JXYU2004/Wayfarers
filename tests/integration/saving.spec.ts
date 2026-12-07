import { returnToProfile } from "../support/navigation";
import { test, expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { validProfile } from "../fixtures";
import { latestDraft } from "../support/drafts";
import { localTestDatabase, withLocalTestData } from "./support/test-data";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const client = () =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

async function browserClient(page: Page) {
  const cookies = await page.context().cookies();
  return createServerClient(url, key, {
    cookies: { getAll: () => cookies, setAll: () => {} },
  });
}

async function currentForm(db: SupabaseClient) {
  const { data, error } = await db
    .from("form")
    .select("form_id::text,user_id,json,created_at,updated_at")
    .single();
  expect(error).toBeNull();
  expect(data).not.toBeNull();
  expect(typeof data!.form_id).toBe("string");
  return data!;
}

test("real survey -> Next.js -> Supabase Auth -> factory -> PostgreSQL", async ({
  page,
}, testInfo) => {
  await withLocalTestData(page, async (testData) => {
    const answers = {
      ...validProfile(),
      destinations: testData.destinations,
      styleNotes: testData.marker,
    };
    await page.goto("/");
    for (const destination of answers.destinations) {
      await page.locator("#destination").fill(destination);
      await page.getByRole("button", { name: "Add destination", exact: true }).click();
    }
    await page.locator("#departureDate").fill(answers.departureDate);
    await page.locator("#returnDate").fill(answers.returnDate);
    await page.locator("#startingLocation").fill(answers.startingLocation);
    await page.locator("#endingLocation").fill(answers.endingLocation);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    for (const label of ["Nature & scenery", "Cities & culture", "Food & local experiences"]) {
      await page
        .getByRole("button", { name: `Select ${label} as a top interest`, exact: true })
        .click();
    }
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.locator("#styleNotes").fill(answers.styleNotes);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Review my profile", exact: true }).click();
    const responsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/trips") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const saved = (await response.json()).profile;
    expect(Object.keys(saved).sort()).toEqual(["answers", "createdAt", "id", "updatedAt"]);
    expect(saved.answers).toEqual(answers);
    await returnToProfile(page);
    await expect(
      page.getByRole("heading", { name: "Your travel profile is ready." }),
    ).toBeVisible();

    const db = await browserClient(page);
    const claims = await db.auth.getClaims();
    expect(claims.error).toBeNull();
    expect(saved.id).toBe(claims.data!.claims.sub);
    const first = await currentForm(db);
    expect(first.user_id).toBe(saved.id);
    expect(first.json).toEqual(answers);
    expect(first.created_at).toBe(saved.createdAt);
    expect(first.updated_at).toBe(saved.updatedAt);
    for (const [table, count] of [
      ["interest", 8],
      ["trip", 1],
      ["destination", 2],
      ["travel_style", 1],
      ["practical_preference", 1],
    ] as const) {
      const result = await db
        .from(table)
        .select("*", { count: "exact", head: true })
        .eq("form_id", first.form_id);
      expect(result.error).toBeNull();
      expect(result.count).toBe(count);
    }

    const readPromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/trips") && response.request().method() === "GET",
    );
    await page.reload();
    const readResponse = await readPromise;
    expect(readResponse.status()).toBe(200);
    expect(readResponse.headers()["cache-control"]).toContain("no-store");
    expect(await readResponse.json()).toEqual({ profile: saved });
    await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
    await page.getByRole("button", { name: "Edit Practical preferences", exact: true }).click();
    await page.getByText("Premium", { exact: true }).click();
    await page.getByRole("button", { name: "Save & return to review", exact: true }).click();
    await expect.poll(async () => (await latestDraft(page))?.profile.budget).toBe("premium");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Choose which answers to use" })).toBeVisible();
    await page.getByRole("button", { name: "Resume unfinished answers", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Review your trip" })).toBeVisible();
    const replacementPromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/trips") && response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save & discover places", exact: true }).click();
    const replacementResponse = await replacementPromise;
    expect(replacementResponse.status()).toBe(200);
    const replacement = (await replacementResponse.json()).profile;
    await returnToProfile(page);
    const second = await currentForm(db);
    expect(second.form_id).not.toBe(first.form_id);
    expect(replacement.id).toBe(saved.id);
    expect(replacement.answers).toEqual({ ...answers, budget: "premium" });
    expect(second.json).toEqual(replacement.answers);
    expect(second.created_at).toBe(replacement.createdAt);
    for (const table of [
      "interest",
      "trip",
      "destination",
      "travel_style",
      "practical_preference",
    ]) {
      const old = await db
        .from(table)
        .select("*", { count: "exact", head: true })
        .eq("form_id", first.form_id);
      expect(old.error).toBeNull();
      expect(old.count).toBe(0);
    }
    await page.getByRole("button", { name: "Reset answers", exact: true }).click();
    expect(await currentForm(db)).toEqual(second);

    const unauthenticated = client();
    const deniedRead = await unauthenticated.from("form").select("*").eq("user_id", saved.id);
    expect(deniedRead.error).not.toBeNull();
    const deniedSave = await unauthenticated.rpc("insert_or_update_form", { p_json: answers });
    expect(deniedSave.error).not.toBeNull();
    for (const leakedId of [saved.id, second.form_id]) {
      const forged = await fetch(`${url}/rest/v1/rpc/insert_or_update_form`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${leakedId}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_json: answers }),
      });
      expect([401, 403]).toContain(forged.status);
    }

    const other = client();
    const otherSession = await other.auth.signInAnonymously();
    if (otherSession.data.user) testData.registerUser(otherSession.data.user.id);
    expect(otherSession.error).toBeNull();
    const hidden = await other.from("form").select("*").eq("user_id", saved.id);
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([]);
    const otherSave = await other
      .rpc("insert_or_update_form", {
        p_json: {
          ...answers,
          user_id: saved.id,
          form_id: second.form_id,
          access_token: "discard-this-canary",
        },
      })
      .single();
    expect(otherSave.error).toBeNull();
    const otherForm = await currentForm(other);
    expect(otherForm.user_id).toBe(otherSession.data.user!.id);
    expect(otherForm.json).toEqual(answers);
    expect(await currentForm(db)).toEqual(second);
    const directWrite = await db.from("form").update({ json: answers }).eq("user_id", saved.id);
    expect(directWrite.error).not.toBeNull();
    const privateCall = await db
      .schema("wayfarers_private")
      .rpc("insert_form_helper", { p_user_id: saved.id, p_json: answers });
    expect(privateCall.error).not.toBeNull();

    await testInfo.attach("real-database-verification", {
      body: JSON.stringify(
        {
          ownerId: saved.id,
          firstFormId: first.form_id,
          replacementFormId: second.form_id,
          otherOwnerId: otherForm.user_id,
          questionnaireAndChildrenVerified: true,
          resetPreservesForm: true,
          missingAndForgedCredentialsDenied: true,
          crossOwnerAccessDenied: true,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  });
});

test("local test data is removed when a scenario fails", async ({ page }) => {
  const admin = await localTestDatabase();
  const createdUsers: string[] = [];
  let destinations: string[] = [];
  await expect(
    withLocalTestData(page, async (testData) => {
      destinations = testData.destinations;
      const db = client();
      const signup = await db.auth.signInAnonymously();
      if (signup.data.user) {
        testData.registerUser(signup.data.user.id);
        createdUsers.push(signup.data.user.id);
      }
      expect(signup.error).toBeNull();
      const save = await db.rpc("insert_or_update_form", {
        p_json: { ...validProfile(), destinations, styleNotes: testData.marker },
      });
      expect(save.error).toBeNull();
      throw new Error("Simulated failure after saving test data");
    }),
  ).rejects.toThrow("Simulated failure after saving test data");
  expect(createdUsers).toHaveLength(1);
  // Values are generated UUIDs and test-owned strings, never submitted user data.
  const ids = createdUsers.map((id) => "'" + id + "'::uuid").join(",");
  const places = destinations.map((value) => "'" + value + "'").join(",");
  const remaining = JSON.parse(
    await admin.query(`select json_build_object(
      'users',(select count(*) from auth.users where id in (${ids})),
      'forms',(select count(*) from public.form where user_id in (${ids})),
      'locations',(select count(*) from public.location where location in (${places}))
    );`),
  );
  expect(remaining).toEqual({ users: 0, forms: 0, locations: 0 });
});
