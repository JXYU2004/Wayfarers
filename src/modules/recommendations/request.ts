import type { TravelProfile } from "@/modules/travel-profile/contract";
import { recommendationPrompt } from "./prompt";

// Accept answers already validated by profile retrieval or the sample-file loader.
export function prepareRecommendationRequest(profile: TravelProfile) {
  return {
    instructions: recommendationPrompt,
    input: JSON.stringify({ profile }),
  };
}
