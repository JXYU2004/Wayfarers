import { z } from "zod";
import { recommendationResponseSchema } from "./contract";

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

export type RecommendationReadResult<T> =
  | { kind: "loaded"; recommendation: T | null }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "auth-unavailable" }
  | { kind: "storage-failed" };
