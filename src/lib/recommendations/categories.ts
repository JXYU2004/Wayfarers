import type { InterestKey } from "@/modules/travel-profile/contract";
import type { CategoryConfiguration, RecommendationCategory } from "@/types/recommendations";

export const recommendationCategories: readonly CategoryConfiguration[] = [
  {
    id: "nature",
    name: "Nature & Scenery",
    icon: "mountain",
    description: "Discover beautiful landscapes, natural wonders and scenic viewpoints.",
  },
  {
    id: "food",
    name: "Food & Drink",
    icon: "utensils",
    description: "Explore local food, restaurants, cafes and culinary experiences.",
  },
  {
    id: "culture",
    name: "Culture & Heritage",
    icon: "landmark",
    description: "Experience local traditions, history, architecture and culture.",
  },
  {
    id: "sightseeing",
    name: "Attractions & Sightseeing",
    icon: "camera",
    description: "Explore iconic landmarks and must-see attractions.",
  },
  {
    id: "adventure",
    name: "Adventure & Activities",
    icon: "compass",
    description: "Find exciting outdoor adventures and unique activities.",
  },
  {
    id: "shopping",
    name: "Shopping & Entertainment",
    icon: "bag",
    description: "Discover shopping districts, markets and entertainment.",
  },
  {
    id: "relaxation",
    name: "Relaxation & Leisure",
    icon: "sun",
    description: "Find peaceful escapes and opportunities to unwind.",
  },
  {
    id: "hiddenGems",
    name: "Hidden Gems & Local Experiences",
    icon: "gem",
    description: "Explore lesser-known places and authentic local experiences.",
  },
];

// Stage 1 names differ from Stage 2. Preserve IDs through this explicit adapter.
export const stageOneCategoryMap = {
  nature: "nature",
  food: "food",
  culture: "culture",
  photography: "sightseeing",
  adventure: "adventure",
  shopping: "shopping",
  relaxation: "relaxation",
  hiddenGems: "hiddenGems",
} as const satisfies Record<InterestKey, RecommendationCategory>;

export function orderCategories(
  favourites: readonly RecommendationCategory[],
  scores: Partial<Record<RecommendationCategory, number>> = {},
) {
  const ranked = [...new Set(favourites)];
  return [
    ...ranked.flatMap((id) => recommendationCategories.filter((category) => category.id === id)),
    ...recommendationCategories
      .filter((category) => !ranked.includes(category.id))
      .sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0)),
  ];
}
