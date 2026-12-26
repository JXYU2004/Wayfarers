import { expect, type Page } from "@playwright/test";
import type { SavedProfile } from "../../src/modules/travel-profile/contract";
import { validProfile } from "../fixtures";

/** Existing-owner arrangement using only the local protocol fixture's signed JWT. */
export async function createOwner(page: Page): Promise<{ id: string }> {
  const session = await (
    await page.request.post("http://127.0.0.1:54329/auth/v1/signup", { data: {} })
  ).json();
  await page.context().addCookies([
    {
      name: "sb-127-auth-token",
      value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      domain: "127.0.0.1",
      path: "/",
      sameSite: "Lax",
    },
  ]);
  return session.user;
}

export async function createSavedOwner(
  page: Page,
  answers = validProfile(),
): Promise<SavedProfile> {
  await createOwner(page);
  const saved = await page.request.post("/api/trips", { data: { profile: answers } });
  expect(saved.status()).toBe(200);
  return (await saved.json()).profile;
}
