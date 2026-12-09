import { NextRequest, NextResponse } from "next/server";
import { findLatestRecommendation, loadLatestRecommendation } from "@/modules/recommendations/read";
import type { RecommendationReadResult } from "@/modules/recommendations/read-contract";

const headers = { "Cache-Control": "no-store" };

export function rejectRecommendationOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin) {
    let sameOrigin = false;
    try {
      const source = new URL(origin);
      const target = new URL(request.url);
      sameOrigin =
        source.host === (request.headers.get("host") || target.host) &&
        source.protocol === target.protocol;
    } catch {
      /* Malformed origins are rejected. */
    }
    if (!sameOrigin)
      return NextResponse.json(
        { code: "ORIGIN_REJECTED", message: "Please open recommendations from Wayfarers." },
        { status: 403, headers },
      );
  }
  return null;
}

export function recommendationFailureResponse(
  kind: Exclude<RecommendationReadResult<never>, { kind: "loaded" }>["kind"],
) {
  const failures = {
    unauthenticated: { status: 401, code: "AUTH_REQUIRED" },
    unavailable: { status: 503, code: "DATABASE_NOT_CONFIGURED" },
    "auth-unavailable": { status: 503, code: "AUTH_UNAVAILABLE" },
    "storage-failed": { status: 502, code: "RECOMMENDATIONS_UNAVAILABLE" },
  };
  const failure = failures[kind];
  return NextResponse.json(
    {
      code: failure.code,
      message:
        kind === "unauthenticated"
          ? "Your browser session could not be verified."
          : "We couldn’t load your recommendations right now. Please try again.",
    },
    { status: failure.status, headers },
  );
}

export async function recommendationReadResponse(request: NextRequest, loadContent: boolean) {
  const rejected = rejectRecommendationOrigin(request);
  if (rejected) return rejected;
  const result = await (loadContent ? loadLatestRecommendation() : findLatestRecommendation());
  if (result.kind === "loaded")
    return NextResponse.json({ recommendation: result.recommendation }, { headers });
  return recommendationFailureResponse(result.kind);
}
