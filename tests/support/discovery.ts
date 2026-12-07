import { mockRecommendations } from "../../src/lib/recommendations/mock-places";
import { recommendationResponseSchema } from "../../src/modules/recommendations/contract";
import type { TravelProfile } from "../../src/modules/travel-profile/contract";
import { validProfile } from "../fixtures";
const categories = {
  nature_and_scenery: "nature",
  food_and_drinks: "food",
  culture_and_heritage: "culture",
  attractions_and_sightseeing: "sightseeing",
  adventure_and_activities: "adventure",
  shopping_and_entertainment: "shopping",
  relaxation_and_leisure: "relaxation",
  hidden_gems_and_local_experiences: "hiddenGems",
} as const;
export function readyDiscoveries(
  input: TravelProfile = { ...validProfile(), topInterests: ["food", "nature", "culture"] },
) {
  const response = recommendationResponseSchema.parse({
    categories: Object.fromEntries(
      Object.entries(categories).map(([key, category]) => [
        key,
        mockRecommendations
          .filter((place) => place.category === category)
          .map((place) => ({
            place_name: place.name,
            tags: place.tags,
            description: place.description,
            personalised_reason: "Chosen for your saved travel interests and pace.",
          })),
      ]),
    ),
  });
  return {
    status: "ready" as const,
    generationId: "11111111-1111-4111-8111-111111111111",
    input,
    response,
  };
}
