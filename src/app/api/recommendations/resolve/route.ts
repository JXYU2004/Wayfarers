import { NextRequest, NextResponse } from "next/server";
import {
  findCurrentRecommendationState,
  resolveRecommendation,
} from "@/modules/recommendations/resolve";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const result = await findCurrentRecommendationState();
  if (result.kind === "resolved")
    return NextResponse.json(
      { ownerId: result.ownerId, resolution: result.resolution },
      { headers: { "Cache-Control": "no-store" } },
    );
  return recommendationFailureResponse(result.kind);
}

// No submitted owner, answers, status or result IDs are accepted by this endpoint.
export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const result = await resolveRecommendation();
  if (result.kind === "resolved")
    return NextResponse.json(result.resolution, { headers: { "Cache-Control": "no-store" } });
  return recommendationFailureResponse(result.kind);
}
