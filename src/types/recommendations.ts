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
  category: RecommendationCategory | null;
  tags: string[];
  description: string;
  personalisedReason?: string;
  imageUrl?: string;
  bookmarkId?: string;
  country?: string;
  source?: BookmarkSource;
}

// Presentation data only: sample history is not a persisted generation record.
export interface RecommendationGeneration {
  id: string;
  tripName: string;
  createdAt: string;
  destinations: string[];
  recommendations: PlaceRecommendation[];
}

export type RecommendationView = "recommendations" | "bookmarks";

export interface RecommendationPreferences {
  favourites: RecommendationCategory[];
  scores: Partial<Record<RecommendationCategory, number>>;
  destinations: string[];
  source: "saved" | "unavailable";
}
import type { BookmarkSource } from "@/modules/recommendations/library-contract";
