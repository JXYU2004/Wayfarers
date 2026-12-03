import { NextRequest, NextResponse } from "next/server";
import { submitTravelProfile } from "@/modules/travel-profile/server";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin) {
    // Next.js can use an internal hostname in request.url. Compare the browser's
    // origin against the public Host header, which the browser cannot override.
    let sameOrigin = false;
    try {
      const source = new URL(origin);
      const target = new URL(request.url);
      sameOrigin =
        source.host === (request.headers.get("host") || target.host) &&
        source.protocol === target.protocol;
    } catch {
      /* A malformed Origin is rejected below. */
    }
    if (!sameOrigin)
      return NextResponse.json(
        { message: "Please submit your profile from Wayfarers." },
        { status: 403, headers },
      );
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json(
      { message: "Send your travel profile as JSON." },
      { status: 415, headers },
    );
  }
  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 32_768)
      return NextResponse.json(
        { message: "This profile is too large. Please shorten your notes." },
        { status: 413, headers },
      );
    body = JSON.parse(text);
  } catch {
    return NextResponse.json(
      { message: "We couldn’t read your profile. Please try again." },
      { status: 400, headers },
    );
  }
  const result = await submitTravelProfile(body);
  switch (result.kind) {
    case "invalid":
      return NextResponse.json(
        {
          message: "Please check the highlighted details before continuing.",
          errors: result.errors,
        },
        { status: 422, headers },
      );
    case "unavailable":
      return NextResponse.json(
        {
          code: "DATABASE_NOT_CONFIGURED",
          message:
            "Development preview: Supabase is not configured. Your profile has not been saved to a database. Your draft is still available in this browser.",
        },
        { status: 503, headers },
      );
    case "saved":
      return NextResponse.json({ profile: result.profile }, { status: 201, headers });
    case "unauthenticated":
      return NextResponse.json(
        {
          code: "AUTH_REQUIRED",
          message: "Your browser session could not be verified. Your draft is still here.",
        },
        { status: 401, headers },
      );
    case "auth-unavailable":
      return NextResponse.json(
        {
          code: "AUTH_UNAVAILABLE",
          message:
            "We couldn’t verify your session right now. Your draft is still here. Please try again.",
        },
        { status: 503, headers },
      );
    case "conflict":
      return NextResponse.json(
        {
          code: "PROFILE_CONFLICT",
          message:
            "This profile reference was already saved with different answers. Your changes have not been saved. Edit an answer to create a new profile, then try again.",
        },
        { status: 409, headers },
      );
    case "storage-failed":
      return NextResponse.json(
        {
          message:
            "We couldn’t save your profile right now. Your draft is safe in this browser. Please try again in a moment.",
        },
        { status: 502, headers },
      );
  }
}
