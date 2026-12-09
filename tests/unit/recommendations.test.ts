import { describe, expect, it } from "vitest";
import { orderCategories, stageOneCategoryMap } from "@/lib/recommendations/categories";
import { mockRecommendations } from "@/lib/recommendations/mock-places";
import { preferencesFromSavedProfile } from "@/lib/recommendations/preferences";
import { confirmedProfile, validProfile } from "../fixtures";

describe("recommendation preference boundary", () => {
  it("reads explicit stars in selection order, independently of numerical scores", () => {
    const profile = validProfile();
    const saved = confirmedProfile({
      ...profile,
      destinations: ["Italy"],
      topInterests: ["photography", "hiddenGems", "food"],
      interests: { ...profile.interests, nature: 10, photography: 0, hiddenGems: 1, food: 2 },
    });
    const original = structuredClone(saved);
    const result = preferencesFromSavedProfile(saved);
    expect(result).toEqual({
      favourites: ["sightseeing", "hiddenGems", "food"],
      scores: {
        nature: 10,
        adventure: 5,
        culture: 5,
        food: 2,
        shopping: 5,
        sightseeing: 0,
        relaxation: 5,
        hiddenGems: 1,
      },
      destinations: ["Italy"],
      source: "saved",
    });
    expect(saved).toEqual(original);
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

  it("keeps stars first, sorts remaining scores, and breaks ties by default order", () => {
    expect(
      orderCategories(["sightseeing", "hiddenGems", "food"], {
        sightseeing: 0,
        hiddenGems: 1,
        food: 2,
        nature: 3,
        culture: 9,
        adventure: 8,
        shopping: 9,
        relaxation: 0,
      }).map((category) => category.id),
    ).toEqual([
      "sightseeing",
      "hiddenGems",
      "food",
      "culture",
      "shopping",
      "adventure",
      "nature",
      "relaxation",
    ]);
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
