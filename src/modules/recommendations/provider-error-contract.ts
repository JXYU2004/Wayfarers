import { z } from "zod";

// Only these public classifications may cross the provider/server boundary.
export const recommendationProviderErrorCodeSchema = z.enum([
  "missing-api-key",
  "missing-model",
  "invalid-model",
  "authentication",
  "model-unavailable",
  "rate-limit",
  "network",
  "provider",
  "timeout",
  "invalid-token-count",
  "empty-response",
  "blocked-response",
  "truncated-response",
  "incomplete-response",
  "invalid-json",
  "invalid-response",
]);

export type RecommendationErrorCode = z.infer<typeof recommendationProviderErrorCodeSchema>;

export function recommendationProviderErrorCode(error: unknown) {
  const parsed = recommendationProviderErrorCodeSchema.safeParse(
    error && typeof error === "object" && "code" in error ? error.code : undefined,
  );
  return parsed.success ? parsed.data : undefined;
}
