import { describe, expect, it } from "vitest";
import { orderCategories, stageOneCategoryMap } from "@/lib/recommendations/categories";
import { mockRecommendations } from "@/lib/recommendations/mock-places";
import {
  readRecommendationPreferences,
  samplePreferences,
  STAGE_ONE_DRAFT_KEY,
} from "@/lib/recommendations/preferences";
import { profileId, sessionId, validProfile } from "../fixtures";

function draft(topInterests = ["photography", "hiddenGems", "food"]) {
  return JSON.stringify({
    version: 1,
    profileId,
    sessionId,
    step: 1,
    profile: { ...validProfile(), topInterests },
  });
}

describe("recommendation preference boundary", () => {
  it("reads explicit stars in selection order, independently of numerical scores", () => {
    const profile = validProfile();
    const raw = JSON.stringify({
      version: 1,
      profileId,
      sessionId,
      step: 1,
      profile: {
        ...profile,
        topInterests: ["photography", "hiddenGems", "food"],
        interests: { ...profile.interests, nature: 10, photography: 0, hiddenGems: 1, food: 2 },
      },
    });
    const reads: string[] = [];
    const result = readRecommendationPreferences({
      getItem: (key) => {
        reads.push(key);
        return raw;
      },
    });
    expect(reads).toEqual([STAGE_ONE_DRAFT_KEY]);
    expect(result).toEqual({
      favourites: ["sightseeing", "hiddenGems", "food"],
      destinations: profile.destinations,
      source: "draft",
    });
  });

  it("maps every Stage 1 interest to a distinct Stage 2 identity", () => {
    expect(new Set(Object.values(stageOneCategoryMap)).size).toBe(8);
    expect(
      orderCategories(["sightseeing", "hiddenGems", "food"]).map((category) => category.id),
    ).toEqual([
      "sightseeing",
      "hiddenGems",
      "food",
      "nature",
      "culture",
      "adventure",
      "shopping",
      "relaxation",
    ]);
  });

  it.each([
    null,
    "invalid json",
    "{}",
    draft([]),
    draft(["food", "food", "nature"]),
    draft(["food", "nature", "unknown"]),
  ])("falls back safely for absent or unusable stars: %s", (raw) => {
    expect(readRecommendationPreferences({ getItem: () => raw }).favourites).toEqual(
      samplePreferences.favourites,
    );
  });

  it("retains available destinations when stars are incomplete", () => {
    expect(readRecommendationPreferences({ getItem: () => draft(["food"]) })).toEqual({
      ...samplePreferences,
      destinations: validProfile().destinations,
    });
  });

  it("handles browser storage being blocked", () => {
    expect(
      readRecommendationPreferences({
        getItem: () => {
          throw new Error("Storage blocked");
        },
      }),
    ).toEqual(samplePreferences);
  });

  it("keeps all places associated with their original category after reordering", () => {
    const reordered = orderCategories(["shopping", "food", "sightseeing"]);
    const places = reordered.flatMap(({ id }) =>
      mockRecommendations.filter((place) => place.category === id),
    );
    expect(new Set(places.map((place) => place.id)).size).toBe(40);
    expect(places).toHaveLength(mockRecommendations.length);
    for (const category of reordered) {
      expect(places.filter((place) => place.category === category.id)).toHaveLength(5);
    }
  });
});
