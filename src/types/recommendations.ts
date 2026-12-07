export type RecommendationCategory =
  | "nature"
  | "food"
  | "culture"
  | "sightseeing"
  | "adventure"
  | "shopping"
  | "relaxation"
  | "hiddenGems";

export interface CategoryConfiguration {
  id: RecommendationCategory;
  name: string;
  description: string;
  icon: string;
}

export interface PlaceRecommendation {
  id: string;
  name: string;
  category: RecommendationCategory;
  tags: string[];
  description: string;
  imageUrl?: string;
  personalisedReason?: string;
}

export interface RecommendationPreferences {
  favourites: RecommendationCategory[];
  destinations: string[];
  source: "draft" | "sample" | "saved";
}
