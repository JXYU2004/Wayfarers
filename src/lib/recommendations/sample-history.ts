import relaxedResponse from "../../../docs/stage-2/results/2026-12-07-optimised/kyoto-relaxed.json";
import singaporeResponse from "../../../docs/stage-2/results/2026-12-07-optimised/singapore.json";
import type { RecommendationResponse } from "@/modules/recommendations/contract";
import type { PlaceRecommendation, RecommendationGeneration } from "@/types/recommendations";

const categoryMap = {
  nature_and_scenery: "nature",
  food_and_drinks: "food",
  culture_and_heritage: "culture",
  attractions_and_sightseeing: "sightseeing",
  adventure_and_activities: "adventure",
  shopping_and_entertainment: "shopping",
  relaxation_and_leisure: "relaxation",
  hidden_gems_and_local_experiences: "hiddenGems",
} as const;

function samplePlaces(
  generationId: string,
  response: RecommendationResponse,
): PlaceRecommendation[] {
  return (Object.keys(categoryMap) as (keyof typeof categoryMap)[]).flatMap((key) =>
    response.categories[key].map((place, index) => ({
      id: `${generationId}:${key}:${index}`,
      name: place.place_name,
      category: categoryMap[key],
      tags: [...place.tags],
      description: place.description,
      personalisedReason: place.personalised_reason,
      imageUrl: `/images/recommendations/${categoryMap[key]}.svg`,
    })),
  );
}

// Fictional, single-library UI examples. Dates/names are illustrative, not
// database metadata. Original response text and empty arrays are preserved.
const historicalSamples: RecommendationGeneration[] = [
  {
    id: "sample-kyoto-relaxed",
    tripName: "Kyoto Relaxed",
    createdAt: "2026-12-07T08:30:00Z",
    destinations: ["Japan"],
    recommendations: samplePlaces("sample-kyoto-relaxed", relaxedResponse),
  },
  {
    id: "sample-singapore-weekend",
    tripName: "Singapore Weekend",
    createdAt: "2026-12-05T02:15:00Z",
    destinations: ["Singapore"],
    recommendations: samplePlaces("sample-singapore-weekend", singaporeResponse),
  },
];

export function sampleGenerationHistory(
  recommendations: PlaceRecommendation[],
): RecommendationGeneration[] {
  return [
    {
      id: "sample-latest",
      tripName: "Japan Inspiration",
      createdAt: "2026-12-09T12:00:00Z",
      destinations: ["Japan"],
      recommendations,
    },
    ...historicalSamples,
  ];
}

export function formatGenerationDate(value: string) {
  return `${new Intl.DateTimeFormat("en-SG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Singapore",
  }).format(new Date(value))} SGT`;
}
