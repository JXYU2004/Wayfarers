import { expect, type Page } from "@playwright/test";

/** Save now leaves the survey; editing tests deliberately reopen preferences. */
export async function expectSaved(page: Page) {
  await expect(page).toHaveURL(/\/recommendations$/);
  await page.getByRole("link", { name: "Wayfarers trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/\/\?edit=preferences$/);
  await expect(
    page.getByRole("heading", { name: "Your travel profile is ready.", exact: true }),
  ).toBeVisible();
}
