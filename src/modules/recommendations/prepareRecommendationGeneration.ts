import "server-only";
import { loadTravelProfileForPreparation } from "@/modules/travel-profile/server";
import { resolveRecommendation } from "./resolve";
import { prepareRecommendationRequest } from "./request";
import {
  MAX_OUTPUT_TOKENS,
  countRecommendationInputTokens,
  generateRecommendations,
} from "./server";
import type { GenerationDiagnostics } from "./server";
import type { RecommendationResponse } from "./contract";
import type { RecommendationRetryTarget } from "./generation-http-contract";
import { recommendationProviderErrorCode } from "./provider-error-contract";
import {
  admitRecommendationGeneration,
  finalizeRecommendationGeneration,
  refundRecommendationTokens,
} from "./generation-storage";

/**
 * Coordinate resolution, matched Form loading, reservation, generation, saving and refunding.
 * Reservation/period details stay in this process; unknown consumption receives no refund.
 */
export async function prepareRecommendationGeneration(retry?: RecommendationRetryTarget) {
  // 1. Reuse the current request's completed/pending work, or load its matching Form.
  const resolutionAttempt = await resolveRecommendation();
  if (resolutionAttempt.kind !== "resolved") return resolutionAttempt;
  const resolution = resolutionAttempt.resolution;
  // Cancellation stays stopped unless explicit Retry targets that request/work.
  if (retry && (resolution.kind === "missing-profile" || retry.requestId !== resolution.requestId))
    return { kind: "request-changed" } as const;
  if (resolution.kind === "cancelled" && retry && retry.workId !== resolution.workId)
    return { kind: "request-changed" } as const;
  if (resolution.kind !== "generation-required" && !(resolution.kind === "cancelled" && retry)) {
    return { kind: "resolved", resolution } as const;
  }

  const { requestId } = resolution;
  const loadAttempt = await loadTravelProfileForPreparation(requestId);
  if (loadAttempt.kind !== "loaded") return loadAttempt;
  if (!loadAttempt.profile) {
    return { kind: "resolved", resolution: { kind: "missing-profile" } } as const;
  }

  const profile = loadAttempt.profile.answers;
  const request = prepareRecommendationRequest(profile);
  // 2. Count the complete input. Counting failure must not spend the user's allowance.
  let inputTokens;
  try {
    inputTokens = await countRecommendationInputTokens(request);
  } catch (error) {
    const errorCode = recommendationProviderErrorCode(error);
    return { kind: "token-count-failed", ...(errorCode ? { errorCode } : {}) } as const;
  }

  // 3. Calculate the reservation here; SQL deducts this amount and claims work atomically.
  const reservedTokens = inputTokens + MAX_OUTPUT_TOKENS;
  const admissionAttempt = retry
    ? await admitRecommendationGeneration(requestId, reservedTokens, retry.workId)
    : await admitRecommendationGeneration(requestId, reservedTokens);
  if (admissionAttempt.kind === "existing-work") return resolveRecommendation();
  if (admissionAttempt.kind === "cancelled") {
    return { kind: "resolved", resolution: admissionAttempt } as const;
  }
  if (admissionAttempt.kind === "missing-profile") {
    return { kind: "resolved", resolution: { kind: "missing-profile" } } as const;
  }
  if (admissionAttempt.kind !== "admitted") return admissionAttempt;

  // 4. Generate. Diagnostics retain known usage even if output validation fails.
  let tokenUsage: GenerationDiagnostics["usage"];
  let response: RecommendationResponse | null = null;
  let errorCode;
  try {
    response = await generateRecommendations(profile, {
      onDiagnostics: (diagnostics) => {
        tokenUsage = diagnostics.usage;
      },
    });
  } catch (error) {
    // No accepted output: record failure below. Unknown usage receives no refund.
    errorCode = recommendationProviderErrorCode(error);
  }

  // Save/link valid output and finalize status. This SQL call does not adjust the balance.
  let finalizationAttempt;
  try {
    finalizationAttempt = await finalizeRecommendationGeneration(
      admissionAttempt,
      profile,
      response,
    );
  } catch {
    // A failed save must still mark the attempt failed; known usage is refunded below.
    if (response === null) return { kind: "storage-failed" } as const;
    try {
      finalizationAttempt = await finalizeRecommendationGeneration(admissionAttempt, profile, null);
    } catch {
      return { kind: "storage-failed" } as const;
    }
  }
  // A repeated/superseded finalization must not issue another refund.
  if (finalizationAttempt.kind === "already-finalized") return resolveRecommendation();

  // 5. Calculate the difference in TypeScript and explicitly refund it afterward.
  // Missing usage keeps the full reservation. Refund failures are not retried automatically.
  const usedTokens = tokenUsage?.totalTokenCount;
  if (usedTokens !== undefined) {
    const refundTokens = Math.max(0, reservedTokens - usedTokens);
    if (usedTokens > reservedTokens) {
      console.log("Token usage exceeded the reservation; no tokens refunded.", {
        reservedTokens,
        usedTokens,
      });
    }
    try {
      await refundRecommendationTokens(admissionAttempt, refundTokens);
    } catch {
      return { kind: "storage-failed" } as const;
    }
  }

  if (finalizationAttempt.kind === "completed") {
    return {
      kind: "resolved",
      resolution: {
        kind: "ready",
        requestId,
        recommendation: finalizationAttempt.recommendation,
      },
    } as const;
  }
  return { kind: "generation-failed", ...(errorCode ? { errorCode } : {}) } as const;
}
