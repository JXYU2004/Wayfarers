import "server-only";
import { z } from "zod";
import { profileSchema } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "./contract";
import type { RecommendationResolutionResult, RecommendationStatus } from "./resolution-contract";

const score = z.number().int().min(0).max(10);
export const recommendationSnapshotSchema = z.strictObject({
  snapshot_version: z.number().int().positive(),
  destinations: z.array(z.string().min(1)).min(1),
  departure_date: z.iso.date(),
  return_date: z.iso.date(),
  nature_score: score,
  adventure_score: score,
  culture_score: score,
  food_score: score,
  shopping_score: score,
  photography_score: score,
  relaxation_score: score,
  hidden_gems_score: score,
});

export const historicalContextSchema = z.strictObject({
  generationId: z.uuid(),
  snapshot: recommendationSnapshotSchema,
  response: recommendationResponseSchema,
});

// Internal handoff to Stage 2.5.3; context is required, even when no set qualifies.
export const preparedRecommendationSchema = z.strictObject({
  kind: z.literal("generation-required"),
  requestId: z.uuid(),
  profile: profileSchema,
  context: historicalContextSchema.nullable(),
});

export type PreparedRecommendation = z.infer<typeof preparedRecommendationSchema>;
export type HistoricalContextPreparationResult =
  | PreparedRecommendation
  | RecommendationResolutionResult<Exclude<RecommendationStatus, { kind: "generation-required" }>>
  | { kind: "request-changed" }
  | { kind: "context-changed" };
