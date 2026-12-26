import { expect, type Page } from "@playwright/test";
import type { CompletedRecommendation } from "../../src/modules/recommendations/read-contract";
import type { RecommendationResponse } from "../../src/modules/recommendations/contract";
import { confirmedProfile, validProfile, userId } from "../fixtures";

const keys = [
  "nature_and_scenery",
  "food_and_drinks",
  "culture_and_heritage",
  "attractions_and_sightseeing",
  "adventure_and_activities",
  "shopping_and_entertainment",
  "relaxation_and_leisure",
  "hidden_gems_and_local_experiences",
] as const;
export const collection: CompletedRecommendation = {
  id: "81000000-0000-4000-8000-000000000001",
  createdAt: "2026-12-15T08:00:00Z",
  tripName: "French discoveries",
  response: {
    categories: Object.fromEntries(
      keys.map((key) => [
        key,
        Array.from({ length: 5 }, (_, index) => ({
          place_name: `Saved ${key} ${index + 1}`,
          tags: ["Local", "Relaxed"],
          description: `A saved place to explore ${key.replaceAll("_", " ")}.`,
          personalised_reason: `Your interest in ${key.replaceAll("_", " ")} makes this a good match.`,
        })),
      ]),
    ) as RecommendationResponse["categories"],
  },
};
export const savedPreferences = confirmedProfile({
  ...validProfile(),
  topInterests: ["food", "nature", "culture"],
});
export const currentRequestId = "82000000-0000-4000-8000-000000000001";
export function summary(result = collection) {
  return { id: result.id, createdAt: result.createdAt, tripName: result.tripName };
}
export async function mockRecommendationReads(page: Page) {
  await page.route("**/api/recommendations/history*", (route) =>
    route.fulfill({
      json: { ownerId: userId, history: [{ ...summary(), destinations: ["France"] }] },
    }),
  );
  await page.route("**/api/recommendations/bookmarks", (route) =>
    route.fulfill({ json: { ownerId: userId, bookmarks: [] } }),
  );
  await page.route("**/api/trips", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { profile: savedPreferences } })
      : route.continue(),
  );
  await page.route("**/api/recommendations/resolve", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({
      json: {
        ownerId: userId,
        resolution: { kind: "ready", requestId: currentRequestId, recommendation: summary() },
      },
    });
  });
  await page.route("**/api/recommendations/latest/content", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { recommendation: collection } });
  });
}

/** Read/navigation regressions isolate generation failures from their fixture state. */
export async function unavailableGeneration(page: Page) {
  let calls = 0;
  await page.route("**/api/recommendations/generate", async (route) => {
    calls++;
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toBeNull();
    await route.fulfill({
      status: 503,
      json: { code: "AUTH_UNAVAILABLE", message: "Controlled generation unavailability" },
    });
  });
  return () => calls;
}
