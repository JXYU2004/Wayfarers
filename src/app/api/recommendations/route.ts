import { NextRequest, NextResponse } from "next/server";
import { generateForCurrentUser, loadCurrentQuota } from "@/modules/recommendations/application";

export const runtime = "nodejs";
// Counting (15s), generation (60s) and quota operations need time to complete.
export const maxDuration = 120;
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const quota = await loadCurrentQuota();
  return quota
    ? NextResponse.json({ quota }, { headers })
    : NextResponse.json(
        { code: "QUOTA_UNAVAILABLE", message: "We couldn’t load your allowance." },
        { status: 503, headers },
      );
}

export async function POST(request: NextRequest) {
  // Generation uses the verified owner's saved answers, never a submitted user ID.
  const origin = request.headers.get("origin");
  const target = new URL(request.url);
  try {
    if (
      !origin ||
      new URL(origin).protocol !== target.protocol ||
      new URL(origin).host !== (request.headers.get("host") || target.host)
    )
      return NextResponse.json(
        { message: "Generate recommendations from Wayfarers." },
        { status: 403, headers },
      );
  } catch {
    return NextResponse.json({ message: "Invalid request origin." }, { status: 403, headers });
  }
  const result = await generateForCurrentUser();
  switch (result.kind) {
    case "generated":
      return NextResponse.json(
        { recommendations: result.recommendations, quota: result.quota },
        { headers },
      );
    case "unauthenticated":
      return NextResponse.json(
        { code: "AUTH_REQUIRED", message: "Your browser session could not be verified." },
        { status: 401, headers },
      );
    case "profile-required":
      return NextResponse.json(
        {
          code: "PROFILE_REQUIRED",
          message: "Save your trip preferences before generating recommendations.",
        },
        { status: 409, headers },
      );
    case "busy":
      return NextResponse.json(
        {
          code: "GENERATION_IN_PROGRESS",
          message: "A generation is already in progress. Please wait and try again shortly.",
          quota: result.quota,
        },
        { status: 409, headers },
      );
    case "exhausted":
      return NextResponse.json(
        {
          code: "TOKEN_ALLOWANCE_EXHAUSTED",
          message: result.quota.resetAt
            ? "You don’t have enough tokens available for another generation."
            : "This profile needs more tokens than your allowance permits. Please shorten your notes.",
          quota: result.quota,
        },
        { status: 429, headers },
      );
    case "failed":
      return NextResponse.json(
        { code: "GENERATION_FAILED", message: result.message },
        { status: 502, headers },
      );
    case "unavailable":
      return NextResponse.json(
        {
          code: "QUOTA_UNAVAILABLE",
          message: "Generation is temporarily unavailable. Please try again shortly.",
        },
        { status: 503, headers },
      );
  }
}
