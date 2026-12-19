import { NextRequest, NextResponse } from "next/server";
import {
  recommendationCancellationRequestSchema,
  recommendationCancellationOutcomeSchema,
} from "@/modules/recommendations/cancellation-contract";
import { cancelRecommendationGeneration } from "@/modules/recommendations/generation-storage";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const target = recommendationCancellationRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!target.success)
    return NextResponse.json(
      { code: "INVALID_CANCELLATION", message: "A valid request and work ID are required." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  try {
    // The body identifies the attempt; the verified session supplies its owner.
    const result = await cancelRecommendationGeneration(target.data);
    if (result.kind !== "cancelled" && result.kind !== "not-cancelled")
      return recommendationFailureResponse(result.kind);
    return NextResponse.json(recommendationCancellationOutcomeSchema.parse(result), {
      status: result.kind === "cancelled" ? 200 : 409,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return recommendationFailureResponse("storage-failed");
  }
}
