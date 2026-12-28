import { z } from "zod";
import { completedRecommendationSchema } from "./read-contract";
import { recommendationProviderErrorCodeSchema } from "./provider-error-contract";

const scope = { ownerId: z.uuid(), requestId: z.uuid() };

// Only the Retry action supplies this target; the server still derives the owner/current Form.
export const recommendationRetryTargetSchema = z.strictObject({
  requestId: z.uuid(),
  workId: z.uuid(),
});
export type RecommendationRetryTarget = z.infer<typeof recommendationRetryTargetSchema>;

export const recommendationGenerationOutcomeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...scope,
    kind: z.literal("ready"),
    recommendation: completedRecommendationSchema,
  }),
  z.strictObject({ ...scope, kind: z.literal("in-progress"), workId: z.uuid() }),
  z.strictObject({ ...scope, kind: z.literal("cancelled"), workId: z.uuid() }),
  z.strictObject({ ownerId: z.uuid(), kind: z.literal("missing-profile") }),
  z.strictObject({
    ...scope,
    kind: z.literal("allowance-exhausted"),
    resetAt: z.iso.datetime({ offset: true }).nullable(),
  }),
  z.strictObject({
    ...scope,
    kind: z.literal("generation-failed"),
    errorCode: recommendationProviderErrorCodeSchema.optional(),
  }),
  z.strictObject({
    ...scope,
    kind: z.literal("token-count-failed"),
    errorCode: recommendationProviderErrorCodeSchema.optional(),
  }),
  // The previous scope is no longer proven. Resolve current metadata before retrying.
  z.strictObject({ kind: z.literal("request-changed") }),
]);

// Preserve the existing recommendation routes' public authentication/origin/storage errors.
const errorSchema = z.strictObject({
  code: z.enum([
    "AUTH_REQUIRED",
    "DATABASE_NOT_CONFIGURED",
    "AUTH_UNAVAILABLE",
    "RECOMMENDATIONS_UNAVAILABLE",
    "ORIGIN_REJECTED",
    "INVALID_GENERATION_RETRY",
  ]),
  message: z.string().min(1),
});

export const recommendationGenerationHttpResponseSchema = z.union([
  recommendationGenerationOutcomeSchema,
  errorSchema,
]);

export type RecommendationGenerationOutcome = z.infer<typeof recommendationGenerationOutcomeSchema>;
export type RecommendationGenerationHttpResponse = z.infer<
  typeof recommendationGenerationHttpResponseSchema
>;

export const recommendationGenerationHttpStatus = {
  ready: 200,
  "in-progress": 202,
  cancelled: 409,
  "missing-profile": 200,
  "allowance-exhausted": 429,
  "generation-failed": 502,
  "token-count-failed": 503,
  "request-changed": 409,
} as const satisfies Record<RecommendationGenerationOutcome["kind"], number>;

// Future generation callers allow the route's 180-second host budget plus transport time.
// Status/read requests keep their separate, short timeout; this does not start work.
export const recommendationGenerationRequestTimeoutMs = 195_000;
