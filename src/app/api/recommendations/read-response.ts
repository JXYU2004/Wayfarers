import { NextRequest, NextResponse } from "next/server";
import { findLatestRecommendation, loadLatestRecommendation } from "@/modules/recommendations/read";

const headers = { "Cache-Control": "no-store" };

export async function recommendationReadResponse(request: NextRequest, loadContent: boolean) {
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

  const result = await (loadContent ? loadLatestRecommendation() : findLatestRecommendation());
  if (result.kind === "loaded")
    return NextResponse.json({ recommendation: result.recommendation }, { headers });

  const failures = {
    unauthenticated: { status: 401, code: "AUTH_REQUIRED" },
    unavailable: { status: 503, code: "DATABASE_NOT_CONFIGURED" },
    "auth-unavailable": { status: 503, code: "AUTH_UNAVAILABLE" },
    "storage-failed": { status: 502, code: "RECOMMENDATIONS_UNAVAILABLE" },
  };
  const failure = failures[result.kind];
  return NextResponse.json(
    {
      code: failure.code,
      message:
        result.kind === "unauthenticated"
          ? "Your browser session could not be verified."
          : "We couldn’t load your recommendations right now. Please try again.",
    },
    { status: failure.status, headers },
  );
}
