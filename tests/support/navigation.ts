import { expect, type Page } from "@playwright/test";

// Profile regression tests return through the real post-save discovery page.
// Recommendation generation itself is exercised by its dedicated browser suite.
export async function returnToProfile(page: Page) {
  await expect(page).toHaveURL(/\/recommendations$/);
  await page.getByRole("link", { name: "Trip preferences", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}
