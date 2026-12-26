import { z } from "zod";
import { completedRecommendationSchema, recommendationSummarySchema } from "./read-contract";
import type { RecommendationReadResult } from "./read-contract";

// Bump these when prompt/output changes make previous work incompatible.
export const recommendationGenerationVersion = { prompt: 1, response: 1 } as const;

const unresolved = [
  z.strictObject({ kind: z.literal("missing-profile") }),
  z.strictObject({ kind: z.literal("generation-required"), requestId: z.uuid() }),
  z.strictObject({ kind: z.literal("in-progress"), requestId: z.uuid(), workId: z.uuid() }),
  z.strictObject({ kind: z.literal("cancelled"), requestId: z.uuid(), workId: z.uuid() }),
] as const;

export const recommendationStatusSchema = z.discriminatedUnion("kind", [
  ...unresolved,
  z.strictObject({
    kind: z.literal("ready"),
    requestId: z.uuid(),
    recommendation: recommendationSummarySchema,
  }),
]);

export const recommendationResolutionSchema = z.discriminatedUnion("kind", [
  ...unresolved,
  z.strictObject({
    kind: z.literal("ready"),
    requestId: z.uuid(),
    recommendation: completedRecommendationSchema,
  }),
]);

export type RecommendationStatus = z.infer<typeof recommendationStatusSchema>;
export const ownedRecommendationStatusSchema = z.strictObject({
  ownerId: z.uuid(),
  resolution: recommendationStatusSchema,
});
export type OwnedRecommendationStatus = z.infer<typeof ownedRecommendationStatusSchema>;
export type RecommendationResolution = z.infer<typeof recommendationResolutionSchema>;
export type RecommendationResolutionResult<T> =
  | { kind: "resolved"; resolution: T }
  | Exclude<RecommendationReadResult<never>, { kind: "loaded" }>;
