import { NextRequest, NextResponse } from "next/server";
import { prepareRecommendationGeneration } from "@/modules/recommendations/prepareRecommendationGeneration";
import { findCurrentRecommendationState } from "@/modules/recommendations/resolve";
import {
  ownedRecommendationStatusSchema,
  recommendationResolutionSchema,
} from "@/modules/recommendations/resolution-contract";
import {
  recommendationGenerationOutcomeSchema,
  recommendationGenerationHttpStatus,
  type RecommendationGenerationOutcome,
  recommendationRetryTargetSchema,
} from "@/modules/recommendations/generation-http-contract";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";
// Counting and generation each allow 60 seconds; leave time for Auth, SQL and settlement.
export const maxDuration = 180;

function outcome(value: RecommendationGenerationOutcome) {
  const parsed = recommendationGenerationOutcomeSchema.safeParse(value);
  if (!parsed.success) return recommendationFailureResponse("storage-failed");
  return NextResponse.json(parsed.data, {
    status: recommendationGenerationHttpStatus[parsed.data.kind],
    headers: { "Cache-Control": "no-store" },
  });
}

function changed() {
  return outcome({ kind: "request-changed" });
}

// Ordinary generation remains input-free and must respect cancellation.
// Explicit Retry supplies requestId/workId so the backend can verify and restart
// the exact cancelled attempt the user chose.
// Submitted owners, answers and accounting are never authoritative.
export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const body: unknown = await request.json().catch(() => null);
  const retryInput =
    body && typeof body === "object" && "retry" in body
      ? recommendationRetryTargetSchema.safeParse(body.retry)
      : null;
  if (retryInput && !retryInput.success)
    return NextResponse.json(
      {
        code: "INVALID_GENERATION_RETRY",
        message: "A valid retry request and work ID are required.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  const retry = retryInput?.success ? retryInput.data : undefined;
  try {
    const before = await findCurrentRecommendationState();
    if (before.kind !== "resolved") return recommendationFailureResponse(before.kind);
    const initial = ownedRecommendationStatusSchema.parse({
      ownerId: before.ownerId,
      resolution: before.resolution,
    });
    if (initial.resolution.kind === "missing-profile")
      return outcome({ kind: "missing-profile", ownerId: initial.ownerId });

    const scope = { ownerId: initial.ownerId, requestId: initial.resolution.requestId };
    // Reuse admission, generation, persistence and settlement. Never retry this call here.
    const generated = retry
      ? await prepareRecommendationGeneration(retry)
      : await prepareRecommendationGeneration();
    switch (generated.kind) {
      case "unavailable":
      case "unauthenticated":
      case "auth-unavailable":
      case "storage-failed":
        return recommendationFailureResponse(generated.kind);
      case "request-changed":
        return changed();
    }

    // Unscoped coordinator failures may only be associated after current scope is reverified.
    const after = await findCurrentRecommendationState();
    if (after.kind !== "resolved") return recommendationFailureResponse(after.kind);
    const current = ownedRecommendationStatusSchema.parse({
      ownerId: after.ownerId,
      resolution: after.resolution,
    });
    if (current.ownerId !== scope.ownerId) return changed();
    const status = current.resolution;
    if (status.kind === "missing-profile")
      return outcome({ kind: "missing-profile", ownerId: current.ownerId });
    if (status.requestId !== scope.requestId) return changed();
    // Counting/quota failure during an explicit retry leaves the cancellation recorded.
    const retryingCancellation =
      retry &&
      status.kind === "cancelled" &&
      status.requestId === retry.requestId &&
      status.workId === retry.workId;

    switch (generated.kind) {
      case "resolved": {
        const parsed = recommendationResolutionSchema.safeParse(generated.resolution);
        if (!parsed.success) return recommendationFailureResponse("storage-failed");
        const resolution = parsed.data;
        if (
          resolution.kind === "ready" &&
          status.kind === "ready" &&
          resolution.requestId === scope.requestId &&
          resolution.recommendation.id === status.recommendation.id
        )
          return outcome({ ...scope, kind: "ready", recommendation: resolution.recommendation });
        if (
          resolution.kind === "cancelled" &&
          status.kind === "cancelled" &&
          resolution.requestId === scope.requestId &&
          resolution.workId === status.workId
        )
          return outcome({ ...scope, kind: "cancelled", workId: resolution.workId });
        if (
          resolution.kind === "in-progress" &&
          status.kind === "in-progress" &&
          resolution.requestId === scope.requestId &&
          resolution.workId === status.workId
        )
          return outcome({ ...scope, kind: "in-progress", workId: resolution.workId });
        // Work may have changed since the coordinator's read. Do not replay generation.
        return changed();
      }
      case "allowance-exhausted":
        return status.kind === "generation-required" || retryingCancellation
          ? outcome({ ...scope, kind: generated.kind, resetAt: generated.resetAt })
          : changed();
      case "generation-failed":
      case "token-count-failed":
        return status.kind === "generation-required" || retryingCancellation
          ? outcome({
              ...scope,
              kind: generated.kind,
              ...(generated.errorCode ? { errorCode: generated.errorCode } : {}),
            })
          : changed();
      default:
        return recommendationFailureResponse("storage-failed");
    }
  } catch {
    // Raw provider/storage exceptions can contain credentials or complete prompt inputs.
    return recommendationFailureResponse("storage-failed");
  }
}
