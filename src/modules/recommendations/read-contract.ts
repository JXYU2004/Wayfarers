import { z } from "zod";
import { profileSchema } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "./contract";

// Reuse Stage 1's complete form validation; the wrapper versions its stored representation.
export const recommendationFormSchema = z.strictObject({
  version: z.literal(1),
  answers: profileSchema,
});
export const recommendationRetrievedFormSchema = z.strictObject({
  id: z.uuid(),
  recommendationForm: recommendationFormSchema,
});

export const recommendationSummarySchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  tripName: z.string().trim().min(1),
});

export const completedRecommendationSchema = recommendationSummarySchema.extend({
  response: recommendationResponseSchema,
});

export type RecommendationSummary = z.infer<typeof recommendationSummarySchema>;
export type CompletedRecommendation = z.infer<typeof completedRecommendationSchema>;
export type RecommendationForm = z.infer<typeof recommendationFormSchema>;
export type RecommendationRetrievedForm = z.infer<typeof recommendationRetrievedFormSchema>;

export type RecommendationReadResult<T> =
  | { kind: "loaded"; recommendation: T | null }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "auth-unavailable" }
  | { kind: "storage-failed" };
