import type { RecommendationResponse } from "@/modules/recommendations/contract";
import type { PlaceRecommendation, RecommendationCategory } from "@/types/recommendations";

const categoryMap = {
  nature_and_scenery: "nature",
  food_and_drinks: "food",
  culture_and_heritage: "culture",
  attractions_and_sightseeing: "sightseeing",
  adventure_and_activities: "adventure",
  shopping_and_entertainment: "shopping",
  relaxation_and_leisure: "relaxation",
  hidden_gems_and_local_experiences: "hiddenGems",
} as const satisfies Record<keyof RecommendationResponse["categories"], RecommendationCategory>;

export function generatedPlaces(response: RecommendationResponse): PlaceRecommendation[] {
  return (Object.keys(categoryMap) as (keyof typeof categoryMap)[]).flatMap((key) =>
    response.categories[key].map((place, index) => ({
      id: `generated-${key}-${index}`,
      category: categoryMap[key],
      name: place.place_name,
      tags: place.tags,
      description: `${place.description} ${place.personalised_reason}`,
    })),
  );
}
