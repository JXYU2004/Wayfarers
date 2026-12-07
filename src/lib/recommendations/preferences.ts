import type { SavedProfile } from "@/modules/travel-profile/contract";
import type { RecommendationPreferences } from "@/types/recommendations";
import { stageOneCategoryMap } from "./categories";

// Isolated fallback when no saved profile can be loaded.
export const samplePreferences: RecommendationPreferences = {
  favourites: ["food", "nature", "culture"],
  scores: {},
  destinations: [],
  source: "sample",
};

export function preferencesFromSavedProfile(profile: SavedProfile): RecommendationPreferences {
  const { topInterests, destinations, interests } = profile.answers;
  // The caller validates the saved profile. Stars retain selection order,
  // independently of numerical scores; Stage 1 has no separate ranking control.
  return {
    favourites: topInterests.map((key) => stageOneCategoryMap[key]),
    scores: Object.fromEntries(
      Object.entries(interests).map(([key, score]) => [
        stageOneCategoryMap[key as keyof typeof interests], score,
      ]),
    ),
    destinations,
    source: "saved",
  };
}
