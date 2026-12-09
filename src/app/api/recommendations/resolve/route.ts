import { NextRequest, NextResponse } from "next/server";
import { resolveRecommendation } from "@/modules/recommendations/resolve";
import { recommendationFailureResponse, rejectRecommendationOrigin } from "../read-response";

export const runtime = "nodejs";

// No submitted owner, answers, status or result IDs are accepted by this endpoint.
export async function POST(request: NextRequest) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const result = await resolveRecommendation();
  if (result.kind === "resolved")
    return NextResponse.json(result.resolution, { headers: { "Cache-Control": "no-store" } });
  return recommendationFailureResponse(result.kind);
}
