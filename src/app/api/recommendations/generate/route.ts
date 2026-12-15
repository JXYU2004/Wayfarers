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

// Input-free, like POST /resolve: submitted answers, identities and accounting are ignored.
export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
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
    const generated = await prepareRecommendationGeneration();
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
        return status.kind === "generation-required"
          ? outcome({ ...scope, kind: generated.kind, resetAt: generated.resetAt })
          : changed();
      case "generation-failed":
      case "token-count-failed":
        return status.kind === "generation-required"
          ? outcome({ ...scope, kind: generated.kind })
          : changed();
      default:
        return recommendationFailureResponse("storage-failed");
    }
  } catch {
    // Raw provider/storage exceptions can contain credentials or complete prompt inputs.
    return recommendationFailureResponse("storage-failed");
  }
}
