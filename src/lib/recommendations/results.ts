import type { CompletedRecommendation } from "@/modules/recommendations/read-contract";
import type { RecommendationResponse } from "@/modules/recommendations/contract";
import type { PlaceRecommendation, RecommendationCategory } from "@/types/recommendations";

export const responseCategoryMap = {
  nature_and_scenery: "nature",
  food_and_drinks: "food",
  culture_and_heritage: "culture",
  attractions_and_sightseeing: "sightseeing",
  adventure_and_activities: "adventure",
  shopping_and_entertainment: "shopping",
  relaxation_and_leisure: "relaxation",
  hidden_gems_and_local_experiences: "hiddenGems",
} as const satisfies Record<keyof RecommendationResponse["categories"], RecommendationCategory>;

/** The caller validates the completed response. IDs identify card occurrences, not saved places. */
export function recommendationsFromResult(result: CompletedRecommendation): PlaceRecommendation[] {
  return Object.entries(responseCategoryMap).flatMap(([key, category]) =>
    result.response.categories[key as keyof typeof responseCategoryMap].map((place, index) => ({
      id: `${result.id}:${category}:${index}`,
      source: { generationId: result.id, category: key as keyof typeof responseCategoryMap, index },
      category,
      name: place.place_name,
      tags: [...place.tags],
      description: place.description,
      personalisedReason: place.personalised_reason,
      imageUrl: `/images/recommendations/${category}.svg`,
    })),
  );
}
