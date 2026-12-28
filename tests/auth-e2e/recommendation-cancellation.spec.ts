import { expect, test, type Page } from "@playwright/test";
import { authOrigin } from "../support/auth-origin";
import { createSavedOwner } from "../support/owners";
import { collection, currentRequestId } from "../support/recommendations";

const service = "http://127.0.0.1:54329";
const workId = "83000000-0000-4000-8000-000000000001";
const nextWorkId = "83000000-0000-4000-8000-000000000002";
const failedMessage =
  "We couldn’t generate recommendations. Your trip preferences are still saved.";
const statusCard = (page: Page) =>
  page.getByRole("region", { name: "Saved recommendation status", exact: true });
async function classify(
  page: Page,
  ownerId: string,
  kind: "in-progress" | "generation-required" | "cancelled",
  work = workId,
) {
  await page.request.post(`${service}/__test/resolution`, {
    data: {
      ownerId,
      resolution: {
        kind,
        requestId: currentRequestId,
        ...(kind !== "generation-required" ? { workId: work } : {}),
      },
    },
  });
}
async function retain(page: Page, ownerId: string) {
  await page.request.post(`${service}/__test/recommendations`, {
    data: {
      recommendations: [
        {
          id: collection.id,
          user_id: ownerId,
          trip_name: collection.tripName,
          created_at: collection.createdAt,
          last_accessed_at: collection.createdAt,
          response: collection.response,
        },
      ],
    },
  });
}
async function confirmCancel(page: Page) {
  await statusCard(page).getByRole("button", { name: "Cancel generation", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Cancel recommendation generation?" });
  await expect(dialog).toContainText("not be refunded");
  await dialog.getByRole("button", { name: "Cancel generation", exact: true }).click();
}
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${service}/__test/reset`);
  // Every test controls generation; no request reaches Gemini or privileged storage.
  await context.route("**/api/recommendations/generate", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
});

test("paused cancellation confirms before updating either tab and keeps older results", async ({
  page,
  context,
}) => {
  const owner = await createSavedOwner(page);
  await retain(page, owner.id);
  await classify(page, owner.id, "in-progress");
  await page.clock.install();
  await page.goto("/recommendations");
  await expect(statusCard(page)).toContainText("Checking the existing work");
  await page.clock.fastForward(61_000);
  await expect(statusCard(page)).toContainText("Automatic status checks have paused");
  const second = await context.newPage();
  await second.goto("/recommendations");
  await expect(statusCard(second)).toContainText("Checking the existing work");
  let cancellations = 0;
  const held = gate();
  await page.route("**/api/recommendations/cancel", async (route) => {
    cancellations++;
    expect(route.request().postDataJSON()).toEqual({ requestId: currentRequestId, workId });
    await held.promise;
    await classify(page, owner.id, "cancelled");
    await route.fulfill({
      json: { kind: "cancelled", ownerId: owner.id, requestId: currentRequestId, workId },
    });
  });
  await statusCard(page).getByRole("button", { name: "Cancel generation", exact: true }).click();
  await page.getByRole("button", { name: "Keep generating", exact: true }).click();
  expect(cancellations).toBe(0);
  await confirmCancel(page);
  await expect(statusCard(page).getByRole("button", { name: "Cancelling…" })).toBeDisabled();
  await expect(statusCard(second)).not.toContainText(failedMessage);
  held.release();
  await expect(statusCard(page)).toContainText(failedMessage);
  await expect(statusCard(second)).toContainText(failedMessage);
  for (const tab of [page, second]) {
    await expect(
      tab.getByRole("region", { name: "Saved recommendation collection", exact: true }),
    ).toContainText(collection.tripName);
    await expect(
      statusCard(tab).getByRole("button", {
        name: "Retry generating recommendations",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      statusCard(tab).getByRole("link", { name: "Trip preferences", exact: true }),
    ).toBeVisible();
    await expect(
      statusCard(tab).getByRole("button", { name: "Cancel generation", exact: true }),
    ).toHaveCount(0);
  }
  expect(cancellations).toBe(1);
});

test("a cancelled POST's late reply cannot replace or detach its newer retry", async ({ page }) => {
  const owner = await createSavedOwner(page);
  await retain(page, owner.id);
  await classify(page, owner.id, "generation-required");
  const old = gate();
  const newer = gate();
  let posts = 0;
  await page.route("**/api/recommendations/generate", async (route) => {
    const first = ++posts === 1;
    await classify(page, owner.id, "in-progress", first ? workId : nextWorkId);
    await (first ? old.promise : newer.promise);
    await route.fulfill({
      status: 202,
      json: {
        kind: "in-progress",
        ownerId: owner.id,
        requestId: currentRequestId,
        workId: first ? workId : nextWorkId,
      },
    });
  });
  await page.route("**/api/recommendations/cancel", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ requestId: currentRequestId, workId });
    await classify(page, owner.id, "cancelled");
    await route.fulfill({
      json: { kind: "cancelled", ownerId: owner.id, requestId: currentRequestId, workId },
    });
  });
  await page.goto("/recommendations");
  await expect(statusCard(page)).toContainText("Creating recommendations");
  await confirmCancel(page);
  await expect(statusCard(page)).toContainText(failedMessage);
  await statusCard(page)
    .getByRole("button", { name: "Retry generating recommendations", exact: true })
    .click();
  await expect.poll(() => posts).toBe(2);
  old.release();
  await expect(statusCard(page)).toContainText("Creating recommendations");
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(statusCard(page)).toContainText("Checking the existing work");
  expect(posts).toBe(2);
  newer.release();
});

test("an unconfirmed cancellation preserves recovery and never claims success", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await classify(page, owner.id, "in-progress");
  await page.route("**/api/recommendations/cancel", (route) =>
    route.fulfill({ status: 502, json: {} }),
  );
  await page.goto("/recommendations");
  await expect(statusCard(page)).toContainText("Checking the existing work");
  await confirmCancel(page);
  await expect(statusCard(page)).toContainText("couldn’t confirm cancellation");
  await expect(
    statusCard(page).getByRole("button", { name: "Cancel generation", exact: true }),
  ).toBeEnabled();
  await expect(
    statusCard(page).getByRole("button", { name: "Retry checking recommendations", exact: true }),
  ).toBeVisible();
  await expect(statusCard(page)).not.toContainText(failedMessage);
});

test("backend cancellation survives reload and a separate context without storage or notifications", async ({
  page,
  browser,
  context,
}) => {
  const owner = await createSavedOwner(page);
  await retain(page, owner.id);
  await classify(page, owner.id, "cancelled");
  let posts = 0;
  await context.route("**/api/recommendations/generate", async (route) => {
    posts++;
    await route.fulfill({ status: 503, json: {} });
  });
  await page.goto("/recommendations");
  await expect(statusCard(page)).toContainText(failedMessage);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(statusCard(page)).toContainText(failedMessage);
  expect(posts).toBe(0);

  // Same verified owner, separate browser storage: no shared notification or attempt history.
  const separate = await browser.newContext({ baseURL: authOrigin });
  try {
    await separate.addCookies(await context.cookies());
    let otherPosts = 0;
    await separate.route("**/api/recommendations/generate", async (route) => {
      otherPosts++;
      expect(route.request().postDataJSON()).toEqual({
        retry: { requestId: currentRequestId, workId },
      });
      await route.fulfill({
        status: 503,
        json: {
          kind: "token-count-failed",
          ownerId: owner.id,
          requestId: currentRequestId,
        },
      });
    });
    const other = await separate.newPage();
    await other.goto("/recommendations");
    await expect(statusCard(other)).toContainText(failedMessage);
    expect(otherPosts).toBe(0);
    await statusCard(other)
      .getByRole("button", { name: "Retry generating recommendations", exact: true })
      .click();
    await expect(statusCard(other)).toContainText("token counting could not be completed");
    expect(otherPosts).toBe(1);
    await other.reload();
    await expect(statusCard(other)).toContainText(failedMessage);
    expect(otherPosts).toBe(1);
  } finally {
    await separate.close();
  }
});

test("completion winning cancellation is reloaded without showing cancellation success", async ({
  page,
}) => {
  const owner = await createSavedOwner(page);
  await retain(page, owner.id);
  await classify(page, owner.id, "in-progress");
  await page.route("**/api/recommendations/cancel", async (route) => {
    await page.request.post(`${service}/__test/resolution`, {
      data: {
        ownerId: owner.id,
        resolution: { kind: "ready", requestId: currentRequestId, recommendation: collection },
      },
    });
    await route.fulfill({
      status: 409,
      json: { kind: "not-cancelled", ownerId: owner.id, requestId: currentRequestId, workId },
    });
  });
  await page.goto("/recommendations");
  await expect(statusCard(page)).toContainText("Checking the existing work");
  await confirmCancel(page);
  await expect(statusCard(page)).toContainText("Completed recommendations were found");
  await expect(statusCard(page)).not.toContainText(failedMessage);
  await expect(
    statusCard(page).getByRole("button", { name: "Cancel generation", exact: true }),
  ).toHaveCount(0);
});
