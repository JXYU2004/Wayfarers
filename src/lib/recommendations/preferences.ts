import { persistedDraftSchema } from "@/modules/travel-profile/contract";
import type { RecommendationPreferences } from "@/types/recommendations";
import { stageOneCategoryMap } from "./categories";

// Read-only integration with Onboarding.tsx. Never update or remove this draft.
export const STAGE_ONE_DRAFT_KEY = "wayfarers:travel-profile:v1";

// Isolated fallback for absent, incomplete, cleared or inaccessible Stage 1 drafts.
export const samplePreferences: RecommendationPreferences = {
  favourites: ["food", "nature", "culture"],
  destinations: [],
  source: "sample",
};

export function readRecommendationPreferences(
  storage: Pick<Storage, "getItem">,
): RecommendationPreferences {
  try {
    const raw = storage.getItem(STAGE_ONE_DRAFT_KEY);
    const result = raw ? persistedDraftSchema.safeParse(JSON.parse(raw)) : null;
    if (!result?.success) return samplePreferences;

    const { topInterests, destinations } = result.data.profile;
    // Stars are independent of numerical scores. Array order is selection order,
    // not an inferred ranking; Stage 1 does not offer an explicit ranking control.
    const favourites = [...new Set(topInterests)].map((key) => stageOneCategoryMap[key]);
    return {
      favourites: favourites.length === 3 ? favourites : samplePreferences.favourites,
      destinations,
      source: favourites.length === 3 ? "draft" : "sample",
    };
  } catch {
    return samplePreferences;
  }
}
