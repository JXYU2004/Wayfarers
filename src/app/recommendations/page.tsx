import type { Metadata } from "next";
import { RecommendationExperience } from "@/components/recommendations/RecommendationExperience";
import { RecommendationCollectionProvider } from "@/components/recommendations/RecommendationCollectionProvider";

export const metadata: Metadata = {
  title: "Discover places | Wayfarers",
  description:
    "Explore places for your next adventure, with your favourite travel interests first.",
};

export default function RecommendationsPage() {
  return (
    <RecommendationCollectionProvider>
      <RecommendationExperience />
    </RecommendationCollectionProvider>
  );
}
