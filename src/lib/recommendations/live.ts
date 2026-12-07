import type { TravelProfile } from "@/modules/travel-profile/contract";
import type { RecommendationResponse } from "@/modules/recommendations/contract";
import type {
  PlaceRecommendation,
  RecommendationCategory,
  RecommendationPreferences,
} from "@/types/recommendations";
import { stageOneCategoryMap } from "./categories";

const categories = {
  nature_and_scenery: "nature",
  food_and_drinks: "food",
  culture_and_heritage: "culture",
  attractions_and_sightseeing: "sightseeing",
  adventure_and_activities: "adventure",
  shopping_and_entertainment: "shopping",
  relaxation_and_leisure: "relaxation",
  hidden_gems_and_local_experiences: "hiddenGems",
} as const satisfies Record<keyof RecommendationResponse["categories"], RecommendationCategory>;

export function savedRecommendationPreferences(profile: TravelProfile): RecommendationPreferences {
  return {
    favourites: profile.topInterests.map((key) => stageOneCategoryMap[key]),
    destinations: profile.destinations,
    source: "saved",
  };
}
export function generatedPlaces(
  response: RecommendationResponse,
  generationId: string,
): PlaceRecommendation[] {
  return (Object.keys(categories) as (keyof typeof categories)[]).flatMap((key) =>
    response.categories[key].map((place, index) => ({
      id: `${generationId}:${categories[key]}:${index}`,
      category: categories[key],
      name: place.place_name,
      tags: place.tags,
      description: place.description,
      personalisedReason: place.personalised_reason,
      imageUrl: `/images/recommendations/${categories[key]}.svg`,
    })),
  );
}
