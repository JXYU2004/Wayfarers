import { expect, test } from "@playwright/test";
import { confirmedProfile } from "../fixtures";
import example from "../../docs/stage-2/recommendation-example.json" with { type: "json" };

test("generation is explicit, replaces sample places and shows exhausted allowance", async ({
  page,
}) => {
  let generations = 0;
  let tokensLeft = 30000;
  const quota = () => ({ weeklyLimit: 30000, tokensLeft, resetAt: "2027-01-15T15:00:00Z" });
  await page.route("**/api/trips", (route) =>
    route.fulfill({ json: { profile: confirmedProfile() } }),
  );
  await page.route("**/api/recommendations", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { quota: quota() } });
    generations++;
    if (generations === 1) {
      tokensLeft = 28476;
      return route.fulfill({ json: { recommendations: example, quota: quota() } });
    }
    tokensLeft = 1000;
    return route.fulfill({
      status: 429,
      json: {
        message: "You don’t have enough tokens available for another generation.",
        quota: quota(),
      },
    });
  });

  await page.goto("/recommendations");
  await expect(
    page.getByText("30,000 of 30,000 tokens available.", { exact: false }),
  ).toBeVisible();
  expect(generations).toBe(0);
  const generate = page.getByRole("button", { name: "Generate recommendations", exact: true });
  await generate.click();
  await expect(page.getByRole("status")).toHaveText("Your recommendations are ready.");
  await expect(page.getByText("Japan sample collection.", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("28,476 of 30,000 tokens available.", { exact: false }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("heading", {
        name: example.categories.culture_and_heritage[0].place_name,
        exact: true,
      })
      .first(),
  ).toBeVisible();

  await generate.click();
  await expect(page.getByRole("status")).toContainText("don’t have enough tokens");
  await expect(page.getByText("1,000 of 30,000 tokens available.", { exact: false })).toBeVisible();
  await expect(page.getByText(/Resets /)).toBeVisible();
  expect(generations).toBe(2);
});
