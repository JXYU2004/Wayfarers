import { z } from "zod";

export const recommendationCancellationRequestSchema = z.strictObject({
  requestId: z.uuid(),
  workId: z.uuid(),
});

export const recommendationCancellationOutcomeSchema =
  recommendationCancellationRequestSchema.extend({
    ownerId: z.uuid(),
    kind: z.enum(["cancelled", "not-cancelled"]),
  });

export type RecommendationCancellationRequest = z.infer<
  typeof recommendationCancellationRequestSchema
>;
export type RecommendationCancellationOutcome = z.infer<
  typeof recommendationCancellationOutcomeSchema
>;
